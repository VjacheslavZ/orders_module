import type { OrderDetailDto } from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { OrdersService } from '../src/modules/orders/orders.service.js';
import { minutesFromNow } from './support/fixtures.js';
import { PRODUCT } from './support/seed-ids.js';
import { createTestApp, type TestApp } from './support/test-app.js';

/**
 * The sweeper's part: queueing `order.expire` jobs. The test app runs no worker,
 * so queued jobs stay queued and can be inspected.
 */
describe('OrdersService.queueOverdueExpiries (sweeper)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  /** Runs the sweep as the cron job does: in its own CLS context. */
  const sweep = () =>
    t.app
      .get(ClsService)
      .run(() => t.app.get(OrdersService).queueOverdueExpiries());

  const placeOrder = async () =>
    (
      await request(t.http)
        .post('/api/orders')
        .send({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
        })
        .expect(201)
    ).body as OrderDetailDto;

  const makeOverdue = (orderId: string) =>
    t.prisma.order.update({
      where: { id: orderId },
      data: { expiresAt: minutesFromNow(-1) },
    });

  interface JobRow {
    state: string;
    start_after: Date;
    singleton_key: string | null;
  }

  const jobsOf = (orderId: string) =>
    t.prisma.$queryRaw<JobRow[]>`
      SELECT state::text, start_after, singleton_key FROM pgboss.job
      WHERE name = 'order.expire' AND data->>'orderId' = ${orderId}
      ORDER BY created_on`;

  const queuedJobsOf = async (orderId: string) =>
    (await jobsOf(orderId)).filter((j) =>
      ['created', 'retry'].includes(j.state),
    );

  it('keys the delayed job of a new order by the order id', async () => {
    const order = await placeOrder();

    await expect(jobsOf(order.id)).resolves.toEqual([
      {
        state: 'created',
        start_after: new Date(order.expiresAt),
        singleton_key: order.id,
      },
    ]);
  });

  it('moves a late delayed job to now instead of adding one', async () => {
    const order = await placeOrder();
    await makeOverdue(order.id);

    const before = Date.now();
    const requeued = await sweep();

    expect(requeued).not.toContain(order.id);
    const jobs = await jobsOf(order.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].start_after.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(jobs[0].start_after.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('queues a job for an overdue order whose job was lost', async () => {
    const order = await placeOrder();
    await makeOverdue(order.id);
    await t.prisma
      .$executeRaw`DELETE FROM pgboss.job WHERE name = 'order.expire' AND data->>'orderId' = ${order.id}`;

    const requeued = await sweep();

    expect(requeued).toContain(order.id);
    await expect(queuedJobsOf(order.id)).resolves.toMatchObject([
      { state: 'created', singleton_key: order.id },
    ]);
  });

  it('queues a new job for an overdue order whose job failed for good', async () => {
    const order = await placeOrder();
    await makeOverdue(order.id);
    await t.prisma
      .$executeRaw`UPDATE pgboss.job SET state = 'failed' WHERE name = 'order.expire' AND data->>'orderId' = ${order.id}`;

    const requeued = await sweep();

    expect(requeued).toContain(order.id);
    const jobs = await jobsOf(order.id);
    expect(jobs.map((j) => j.state)).toEqual(['failed', 'created']);
  });

  it('never leaves more than one queued job per order, however often it runs', async () => {
    const order = await placeOrder();
    await makeOverdue(order.id);
    await t.prisma
      .$executeRaw`DELETE FROM pgboss.job WHERE name = 'order.expire' AND data->>'orderId' = ${order.id}`;

    await sweep();
    await sweep();
    await Promise.all([sweep(), sweep()]);

    await expect(queuedJobsOf(order.id)).resolves.toHaveLength(1);
  });

  it('leaves orders alone that are not due, paid or already expired', async () => {
    const notDue = await placeOrder();
    const paid = await placeOrder();
    const expired = await placeOrder();
    await t.prisma.order.update({
      where: { id: paid.id },
      data: {
        paymentStatus: 'paid',
        status: 'confirmed',
        expiresAt: minutesFromNow(-1),
      },
    });
    await t.prisma.order.update({
      where: { id: expired.id },
      data: {
        paymentStatus: 'expired',
        status: 'cancelled',
        expiresAt: minutesFromNow(-1),
      },
    });
    const before = await Promise.all(
      [notDue, paid, expired].map((o) => jobsOf(o.id)),
    );

    const requeued = await sweep();

    for (const order of [notDue, paid, expired]) {
      expect(requeued).not.toContain(order.id);
    }
    await expect(
      Promise.all([notDue, paid, expired].map((o) => jobsOf(o.id))),
    ).resolves.toEqual(before);
  });
});
