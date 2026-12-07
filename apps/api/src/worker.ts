import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { Env } from './config/env.js';
import { AppLogger } from './infrastructure/logging/app-logger.js';
import { WorkerModule } from './worker.module.js';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: true,
  });
  const format = app
    .get(ConfigService<Env, true>)
    .get('LOG_FORMAT', { infer: true });
  app.useLogger(new AppLogger(format));
  // SIGTERM -> pg-boss finishes active jobs (graceful) before the process exits.
  app.enableShutdownHooks();
  new Logger('Worker').log('Worker started');
}
await bootstrap();
