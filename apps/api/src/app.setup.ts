import {
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { IDEMPOTENCY_KEY_HEADER } from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import { ApiExceptionFilter } from './common/errors/api-exception.filter.js';
import { RequestValidationError } from './common/errors/app-error.js';
import type { Env } from './config/env.js';
import { REQUEST_ID_HEADER } from './infrastructure/logging/log-context.js';
import { requestLogging } from './infrastructure/logging/request-logging.js';

/** HTTP setup shared by main.ts and the integration tests, so tests hit the same app. */
export function configureApp(app: INestApplication): INestApplication {
  const config = app.get(ConfigService<Env, true>);

  // First, so every response carries them, errors and 404s included: Helmet 8's headers
  // and defaults, built into Nest 12.1+ (no X-Powered-By, nosniff, a strict CSP, ...).
  app.useSecurityHeaders();
  // Next, so every request gets an ID and a log line, CORS preflights included (the CORS
  // middleware answers them itself). Before the CLS middleware (mounted at init), which
  // takes the request ID from it.
  app.use(requestLogging(app.get(ClsService)));
  // Cross-origin calls only from the listed origins; none by default (same origin).
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', IDEMPOTENCY_KEY_HEADER, REQUEST_ID_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER],
  });

  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new RequestValidationError(
          issues.map((issue) => ({
            path: (issue.path ?? [])
              .map((segment) =>
                typeof segment === 'object' ? segment.key : segment,
              )
              .map(String)
              .join('.'),
            message: issue.message,
          })),
        ),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(app.get(HttpAdapterHost)));
  return app;
}
