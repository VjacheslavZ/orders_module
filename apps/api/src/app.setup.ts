import {
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';

/** HTTP setup shared by main.ts and the integration tests, so tests hit the same app. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}
