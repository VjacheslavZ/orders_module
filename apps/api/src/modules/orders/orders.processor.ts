import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Queues } from '@orders/shared';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { OrdersService } from './orders.service.js';

/** Order expiry: a precise delayed job per order plus a cron sweeper as a safety net. */
@Injectable()
export class OrdersProcessor implements OnApplicationBootstrap {
  private readonly logger = new Logger(OrdersProcessor.name);

  constructor(
    private readonly queue: QueueService,
    private readonly orders: OrdersService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(Queues.orderExpire, async (job) => {
      const expired = await this.orders.expire(job.data.orderId);
      if (expired) this.logger.log(`Order ${job.data.orderId} expired`);
    });

    // The sweeper only queues jobs: each order expires in its own job, with its
    // own retries, so one failing order cannot hold up the others.
    await this.queue.work(Queues.orderExpireSweep, async () => {
      for (const orderId of await this.orders.queueOverdueExpiries()) {
        this.logger.warn(
          `Sweeper queued expiry of order ${orderId} (its delayed job was missing)`,
        );
      }
    });
  }
}
