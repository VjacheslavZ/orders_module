import request from 'supertest';
import { createTestApp, type TestApp } from './support/test-app.js';

describe('integration test harness', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  it('boots the API against its own migrated database', async () => {
    await request(t.http).get('/api/health').expect(200, { status: 'ok' });

    const [{ db }] = await t.prisma.$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    expect(db).toMatch(/^test_/);
  });

  it('starts from the seed data', async () => {
    await expect(t.prisma.product.count()).resolves.toBe(7);
    await expect(t.prisma.customer.count()).resolves.toBe(4);
    await expect(t.prisma.order.count()).resolves.toBe(0);
  });
});
