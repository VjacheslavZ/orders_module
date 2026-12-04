import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

export interface TestApp {
  app: INestApplication;
  /** Pass to supertest: `request(t.http).get('/api/...')`. */
  http: ReturnType<INestApplication['getHttpServer']>;
  /** Direct database access for arranging and asserting. */
  prisma: PrismaService;
  close: () => Promise<void>;
}

/**
 * The real HTTP API (AppModule, same setup as main.ts) on this test file's own
 * database. Nothing is mocked unless `override` replaces a provider, e.g.
 * `(b) => b.overrideProvider(EmailSender).useValue(fake)`.
 */
export async function createTestApp(
  override: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<TestApp> {
  const moduleRef = await override(
    Test.createTestingModule({ imports: [AppModule] }),
  ).compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return {
    app,
    http: app.getHttpServer(),
    prisma: app.get(PrismaService),
    close: () => app.close(),
  };
}
