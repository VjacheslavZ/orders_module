import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';
import { AppLogger } from './infrastructure/logging/app-logger.js';

async function bootstrap() {
  // Logs from startup are held until the app logger (format from the config) is set.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService<Env, true>);
  app.useLogger(new AppLogger(config.get('LOG_FORMAT', { infer: true })));
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
