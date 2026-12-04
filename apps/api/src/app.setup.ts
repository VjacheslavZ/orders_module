import {
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ApiExceptionFilter } from './common/errors/api-exception.filter.js';
import { RequestValidationError } from './common/errors/app-error.js';

/** HTTP setup shared by main.ts and the integration tests, so tests hit the same app. */
export function configureApp(app: INestApplication): INestApplication {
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
