import { Test } from '@nestjs/testing';
import { WorkerModule } from '../../src/worker.module.js';

export interface TestWorker {
  close: () => Promise<void>;
}

/**
 * The real worker process (WorkerModule, as in worker.ts) on this test file's
 * database: it consumes the pg-boss queues and runs the cron schedules until closed.
 */
export async function startTestWorker(): Promise<TestWorker> {
  const moduleRef = await Test.createTestingModule({
    imports: [WorkerModule],
  }).compile();
  // Runs the lifecycle hooks: pg-boss starts, the processors begin to work.
  await moduleRef.init();
  return { close: () => moduleRef.close() };
}
