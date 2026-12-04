import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
 * database. Nothing is mocked; use `Test.createTestingModule` directly to override.
 */
export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return {
    app,
    http: app.getHttpServer(),
    prisma: app.get(PrismaService),
    close: () => app.close(),
  };
}
