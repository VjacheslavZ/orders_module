import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { JobPayloads, QueueName } from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import {
  fromPrisma,
  PgBoss,
  type Job,
  type SendOptions,
  type UpdateOptions,
} from 'pg-boss';
import type { Env } from '../../config/env.js';
import type { TxHost } from '../transactions/tx.js';
import { QUEUE_DEFINITIONS, SCHEDULES } from './queue.definitions.js';

export const QUEUE_ROLE = Symbol('QUEUE_ROLE');
/** api: only sends jobs. worker: also consumes, supervises and runs cron. */
export type QueueRole = 'api' | 'worker';

export type JobHandler<Q extends QueueName> = (
  job: Job<JobPayloads[Q]>,
) => Promise<void>;

@Injectable()
export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private readonly boss: PgBoss;

  constructor(
    config: ConfigService<Env, true>,
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly cls: ClsService,
    @Inject(QUEUE_ROLE) private readonly role: QueueRole,
  ) {
    const isWorker = role === 'worker';
    // pg-boss owns its own small pool; Prisma transactions are only borrowed per send().
    this.boss = new PgBoss({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      application_name: `orders-${role}`,
      max: 5,
      migrate: true,
      supervise: isWorker,
      schedule: isWorker,
    });
    this.boss.on('error', (error) => this.logger.error(error));
  }

  async onModuleInit() {
    await this.boss.start();
    for (const [name, definition] of Object.entries(QUEUE_DEFINITIONS)) {
      if (definition.deadLetter) {
        await this.ensureQueue(definition.deadLetter, {});
      }
      await this.ensureQueue(name, definition);
    }
    if (this.role === 'worker') {
      for (const { queue, cron } of SCHEDULES) {
        await this.boss.schedule(queue, cron);
      }
    }
    this.logger.log(`pg-boss started (role: ${this.role})`);
  }

  async onApplicationShutdown() {
    await this.boss.stop({ graceful: true, timeout: 20_000 });
  }

  /**
   * Enqueue a job. Inside a `@Transactional()` method the job is written in the
   * same Prisma transaction, so it exists if and only if the business change commits.
   */
  async send<Q extends QueueName>(
    queue: Q,
    data: JobPayloads[Q],
    options: SendOptions = {},
  ): Promise<string | null> {
    const db = this.txHost.isTransactionActive()
      ? fromPrisma(this.txHost.tx)
      : undefined;
    return this.boss.send(queue, data, { ...options, ...(db && { db }) });
  }

  /**
   * Updates the queued (created or retry) job with this `singletonKey`, or sends
   * one if there is none: at most one queued job per key, on any queue policy.
   * Joins the active transaction like `send()`.
   */
  async upsert<Q extends QueueName>(
    queue: Q,
    data: JobPayloads[Q],
    options: UpdateOptions & { singletonKey: string },
  ): Promise<{ inserted: boolean }> {
    const db = this.txHost.isTransactionActive()
      ? fromPrisma(this.txHost.tx)
      : undefined;
    const { inserted } = await this.boss.upsert(queue, data, {
      ...options,
      ...(db && { db }),
    });
    return { inserted: inserted > 0 };
  }

  /**
   * Consume a queue. Each job runs in its own CLS context so handlers can use
   * `@Transactional()`. Handlers must be idempotent: delivery is at-least-once.
   */
  async work<Q extends QueueName>(
    queue: Q,
    handler: JobHandler<Q>,
    options: { localConcurrency?: number } = {},
  ): Promise<void> {
    await this.consume(queue, handler, options);
  }

  /**
   * Consume the dead-letter queue of `queue`: jobs that failed on every retry,
   * with the same payload. Same rules as `work()`.
   */
  async workDeadLetter<Q extends QueueName>(
    queue: Q,
    handler: JobHandler<Q>,
  ): Promise<void> {
    const deadLetter = QUEUE_DEFINITIONS[queue].deadLetter;
    if (!deadLetter) throw new Error(`Queue ${queue} has no dead-letter queue`);
    await this.consume(deadLetter, handler, {});
  }

  private async consume<Q extends QueueName>(
    queue: string,
    handler: JobHandler<Q>,
    options: { localConcurrency?: number },
  ): Promise<void> {
    await this.boss.work<JobPayloads[Q]>(
      queue,
      { batchSize: 1, localConcurrency: options.localConcurrency ?? 1 },
      async (jobs) => {
        for (const job of jobs) {
          await this.cls.run(() => handler(job));
        }
      },
    );
    this.logger.log(`Worker listening on ${queue}`);
  }

  /**
   * createQueue is idempotent (insert ... on conflict do nothing, under an
   * advisory lock), so API and worker instances can all call it on boot.
   * updateQueue then applies retry-policy changes to queues that already exist.
   */
  private async ensureQueue(
    name: string,
    definition: (typeof QUEUE_DEFINITIONS)[QueueName],
  ) {
    await this.boss.createQueue(name, definition);
    if (Object.keys(definition).length > 0) {
      await this.boss.updateQueue(name, definition);
    }
  }
}
