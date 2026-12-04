import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // SIGTERM -> pg-boss finishes active jobs (graceful) before the process exits.
  app.enableShutdownHooks();
  new Logger('Worker').log('Worker started');
}
await bootstrap();
