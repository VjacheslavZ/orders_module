import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { WorkerModule } from '../../src/worker.module.js';

export interface TestWorker {
  close: () => Promise<void>;
}

/**
 * The real worker process (WorkerModule, as in worker.ts) on this test file's
 * database: it consumes the pg-boss queues and runs the cron schedules until closed.
 * Nothing is mocked unless `override` replaces a provider, e.g.
 * `(b) => b.overrideProvider(RefundProvider).useValue(fake)`.
 */
export async function startTestWorker(
  override: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<TestWorker> {
  const moduleRef = await override(
    Test.createTestingModule({ imports: [WorkerModule] }),
  ).compile();
  // Runs the lifecycle hooks: pg-boss starts, the processors begin to work.
  await moduleRef.init();
  return { close: () => moduleRef.close() };
}
