import { Logger } from '@nestjs/common';
import { Queues, type OrderDetailDto } from '@orders/shared';
import request from 'supertest';
import { PRODUCT } from './support/seed-ids.js';

// Every email fails, for this file only. Set before the app is imported: the
// configuration is read when its modules load (each test file has its own).
process.env.EMAIL_FAILURE_RATE = '1';
const { createTestApp } = await import('./support/test-app.js');
const { startTestWorker } = await import('./support/test-worker.js');
type TestApp = Awaited<ReturnType<typeof createTestApp>>;
type TestWorker = Awaited<ReturnType<typeof startTestWorker>>;

const EMAIL_ERROR = 'Simulated email provider failure';

/** The email provider is down: retries, then the dead-letter handler. */
describe('notification emails when sending fails', () => {
  let t: TestApp;
  let worker: TestWorker;

  beforeAll(async () => {
    t = await createTestApp();
    worker = await startTestWorker();
  });

  afterAll(async () => {
    await worker?.close();
    await t?.close();
  });

  const placeAndPay = async () => {
    const order = (
      await request(t.http)
        .post('/api/orders')
        .send({
          email: 'alice@example.com',
          items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
        })
        .expect(201)
    ).body as OrderDetailDto;
    await request(t.http)
      .post(`/api/orders/${order.id}/payments`)
      .send({ outcome: 'success' })
      .expect(200);
    return order;
  };

  interface JobRow {
    state: string;
    retry_count: number;
  }

  const jobs = (queue: string, orderId: string) =>
    t.prisma.$queryRaw<JobRow[]>`
      SELECT state::text, retry_count FROM pgboss.job
      WHERE name = ${queue} AND data->>'orderId' = ${orderId}
      ORDER BY created_on`;

  const notification = (orderId: string) =>
    t.prisma.notification.findUniqueOrThrow({
      where: { orderId_type: { orderId, type: 'order_confirmed' } },
      select: { status: true, attempts: true, lastError: true, sentAt: true },
    });

  const eventually = (assertion: () => Promise<void>) =>
    vi.waitFor(assertion, { timeout: 15_000, interval: 200 });

  /**
   * Runs the waiting retry now instead of after its backoff delay. pg-boss counts
   * a retry when it starts it, so `lastRetry` lets this one start but no other.
   */
  const retryNow = (orderId: string, changes: { lastRetry?: boolean } = {}) =>
    changes.lastRetry
      ? t.prisma.$executeRaw`
          UPDATE pgboss.job SET start_after = now(), retry_limit = retry_count + 1
          WHERE name = ${Queues.notifyOrderConfirmed} AND data->>'orderId' = ${orderId}`
      : t.prisma.$executeRaw`
          UPDATE pgboss.job SET start_after = now()
          WHERE name = ${Queues.notifyOrderConfirmed} AND data->>'orderId' = ${orderId}`;

  /** The order the API shows, minus the fields that are not about its state. */
  const orderState = async (orderId: string) => {
    const { body } = await request(t.http)
      .get(`/api/orders/${orderId}`)
      .expect(200);
    const { status, paymentStatus, paidAt } = body as OrderDetailDto;
    return { status, paymentStatus, paidAt };
  };

  it('retries the failing email and leaves the paid order as it is', async () => {
    const order = await placeAndPay();
    const paid = await orderState(order.id);
    expect(paid).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });

    await eventually(async () => {
      expect(await jobs(Queues.notifyOrderConfirmed, order.id)).toEqual([
        { state: 'retry', retry_count: 0 },
      ]);
    });
    await expect(notification(order.id)).resolves.toEqual({
      status: 'pending',
      attempts: 1,
      lastError: EMAIL_ERROR,
      sentAt: null,
    });

    await retryNow(order.id);
    await eventually(async () => {
      expect(await jobs(Queues.notifyOrderConfirmed, order.id)).toEqual([
        { state: 'retry', retry_count: 1 },
      ]);
    });
    await expect(notification(order.id)).resolves.toMatchObject({
      status: 'pending',
      attempts: 2,
    });
    await expect(orderState(order.id)).resolves.toEqual(paid);
  });

  it('marks the email failed and raises one alert once the retries run out', async () => {
    const errors = vi.spyOn(Logger.prototype, 'error');
    const order = await placeAndPay();
    const alertsFor = () =>
      errors.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.startsWith('ALERT') &&
          message.includes(order.number),
      );
    await eventually(async () => {
      expect(await jobs(Queues.notifyOrderConfirmed, order.id)).toEqual([
        { state: 'retry', retry_count: 0 },
      ]);
    });

    await retryNow(order.id, { lastRetry: true });

    const deadLetter = `${Queues.notifyOrderConfirmed}.dlq`;
    await eventually(async () => {
      expect(await jobs(deadLetter, order.id)).toEqual([
        { state: 'completed', retry_count: 0 },
      ]);
    });
    await expect(jobs(Queues.notifyOrderConfirmed, order.id)).resolves.toEqual([
      { state: 'failed', retry_count: 1 },
    ]);
    const failed = await notification(order.id);
    expect(failed).toEqual({
      status: 'failed',
      attempts: 2,
      lastError: EMAIL_ERROR,
      sentAt: null,
    });
    expect(alertsFor()).toEqual([
      [
        `ALERT: order_confirmed email for ${order.number} to alice@example.com ` +
          `failed for good after 2 attempts: ${EMAIL_ERROR}`,
      ],
    ]);
    await expect(orderState(order.id)).resolves.toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
    });

    // The dead-letter job delivered again: no second alert, nothing changes.
    await t.prisma.$executeRaw`
      INSERT INTO pgboss.job (name, data)
      VALUES (${deadLetter}, ${JSON.stringify({ orderId: order.id })}::jsonb)`;
    await eventually(async () => {
      expect(await jobs(deadLetter, order.id)).toEqual([
        { state: 'completed', retry_count: 0 },
        { state: 'completed', retry_count: 0 },
      ]);
    });
    await expect(notification(order.id)).resolves.toEqual(failed);
    expect(alertsFor()).toHaveLength(1);
  });
});
