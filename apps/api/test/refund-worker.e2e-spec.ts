import { Logger } from '@nestjs/common';
import { Queues, type OrderDetailDto } from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { QueueService } from '../src/infrastructure/queue/queue.service.js';
import {
  RefundProvider,
  type RefundRequest,
  type RefundResult,
} from '../src/modules/payments/refund.provider.js';
import { startMailpit, type Mailpit } from './support/mailpit.js';
import { PRODUCT } from './support/seed-ids.js';
import type { TestApp } from './support/test-app.js';
import type { TestWorker } from './support/test-worker.js';

const PROVIDER_ERROR = 'Provider down (test)';

/** The payment provider, as the test wants it: it records each call and can fail. */
class FakeRefundProvider extends RefundProvider {
  failing = false;
  readonly calls: RefundRequest[] = [];

  async refund(request: RefundRequest): Promise<RefundResult> {
    this.calls.push(request);
    if (this.failing) throw new Error(PROVIDER_ERROR);
    return { reference: `re_test_${request.idempotencyKey}` };
  }
}

/**
 * Refunds end to end: the API accepts the request, the real worker calls the
 * provider (a fake) and records the refund, and the refund email arrives in a
 * Mailpit container of this file's own.
 */
describe('refunds through the worker', () => {
  const provider = new FakeRefundProvider();
  let mailpit: Mailpit;
  let t: TestApp;
  let worker: TestWorker;

  beforeAll(async () => {
    mailpit = await startMailpit();
    // Set before the app is imported: the configuration is read when its modules load.
    process.env.SMTP_HOST = mailpit.smtpHost;
    process.env.SMTP_PORT = String(mailpit.smtpPort);
    const { createTestApp } = await import('./support/test-app.js');
    const { startTestWorker } = await import('./support/test-worker.js');
    t = await createTestApp();
    worker = await startTestWorker((b) =>
      b.overrideProvider(RefundProvider).useValue(provider),
    );
  }, 120_000);

  afterAll(async () => {
    await worker?.close();
    await t?.close();
    await mailpit?.stop();
  });

  beforeEach(() => {
    provider.failing = false;
    provider.calls.length = 0;
  });

  const paidOrder = async () => {
    const order = (
      await request(t.http)
        .post('/api/orders')
        .send({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.headphones, quantity: 1 }],
        })
        .expect(201)
    ).body as OrderDetailDto;
    await request(t.http)
      .post(`/api/orders/${order.id}/payments`)
      .send({ outcome: 'success' })
      .expect(200);
    return order;
  };

  const requestRefund = (orderId: string) =>
    request(t.http).post(`/api/orders/${orderId}/refund`).expect(202);

  const getOrder = async (orderId: string) =>
    (await request(t.http).get(`/api/orders/${orderId}`).expect(200))
      .body as OrderDetailDto;

  const refundRow = (orderId: string) =>
    t.prisma.refund.findUniqueOrThrow({
      where: { orderId },
      select: {
        id: true,
        status: true,
        attempts: true,
        providerReference: true,
        failureReason: true,
        completedAt: true,
      },
    });

  interface JobRow {
    state: string;
    retry_count: number;
  }

  const jobs = (queue: string, orderId: string) =>
    t.prisma.$queryRaw<JobRow[]>`
      SELECT state::text, retry_count FROM pgboss.job
      WHERE name = ${queue} AND data->>'orderId' = ${orderId}
      ORDER BY created_on`;

  const eventually = (assertion: () => Promise<void>) =>
    vi.waitFor(assertion, { timeout: 15_000, interval: 200 });

  const untilRefunded = (orderId: string) =>
    eventually(async () => {
      expect((await getOrder(orderId)).paymentStatus).toBe('refunded');
    });

  const refundEmails = (order: OrderDetailDto) =>
    mailpit.emailsAbout(`Refund for order ${order.number}`);

  it('refunds the order with the provider and emails the customer', async () => {
    const order = await paidOrder();

    await requestRefund(order.id);
    await untilRefunded(order.id);

    const refunded = await getOrder(order.id);
    expect(refunded).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
      refundedAt: expect.any(String),
      availableActions: [],
    });
    const row = await refundRow(order.id);
    expect(row).toEqual({
      id: row.id,
      status: 'succeeded',
      attempts: 1,
      providerReference: `re_test_${row.id}`,
      failureReason: null,
      completedAt: expect.any(Date),
    });
    expect(provider.calls).toEqual([
      { idempotencyKey: row.id, amount: order.total, currency: 'GBP' },
    ]);
    await eventually(async () => {
      expect(await refundEmails(order)).toHaveLength(1);
    });
    const [email] = await refundEmails(order);
    expect(email.to).toEqual(['bob@example.com']);
  });

  it('changes nothing when the refund job or its dead-letter job runs after the refund', async () => {
    const order = await paidOrder();
    await requestRefund(order.id);
    await untilRefunded(order.id);
    await eventually(async () => {
      expect(await refundEmails(order)).toHaveLength(1);
    });
    const before = await refundRow(order.id);

    await t.app
      .get(ClsService)
      .run(() =>
        t.app
          .get(QueueService)
          .send(Queues.refundProcess, { orderId: order.id }),
      );
    await eventually(async () => {
      expect(await jobs(Queues.refundProcess, order.id)).toEqual([
        { state: 'completed', retry_count: 0 },
        { state: 'completed', retry_count: 0 },
      ]);
    });

    const deadLetter = `${Queues.refundProcess}.dlq`;
    await t.prisma.$executeRaw`
      INSERT INTO pgboss.job (name, data)
      VALUES (${deadLetter}, ${JSON.stringify({ orderId: order.id })}::jsonb)`;
    await eventually(async () => {
      expect(await jobs(deadLetter, order.id)).toEqual([
        { state: 'completed', retry_count: 0 },
      ]);
    });

    expect(provider.calls).toHaveLength(1);
    await expect(refundRow(order.id)).resolves.toEqual(before);
    expect((await getOrder(order.id)).paymentStatus).toBe('refunded');
    await expect(refundEmails(order)).resolves.toHaveLength(1);
  });

  it('marks the refund failed once retries run out, and refunds when asked again', async () => {
    const errors = vi.spyOn(Logger.prototype, 'error');
    const order = await paidOrder();
    const alerts = () =>
      errors.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.startsWith(`ALERT: refund of ${order.number}`),
      );
    provider.failing = true;

    await requestRefund(order.id);
    await eventually(async () => {
      expect(await jobs(Queues.refundProcess, order.id)).toEqual([
        { state: 'retry', retry_count: 0 },
      ]);
    });
    await expect(refundRow(order.id)).resolves.toMatchObject({
      status: 'pending',
      attempts: 1,
      failureReason: PROVIDER_ERROR,
    });
    expect((await getOrder(order.id)).paymentStatus).toBe('refund_pending');

    // Let the next retry run now, and be the last one (pg-boss counts a retry
    // when it starts it).
    await t.prisma.$executeRaw`
      UPDATE pgboss.job SET start_after = now(), retry_limit = retry_count + 1
      WHERE name = ${Queues.refundProcess} AND data->>'orderId' = ${order.id}`;
    await eventually(async () => {
      expect(await jobs(`${Queues.refundProcess}.dlq`, order.id)).toEqual([
        { state: 'completed', retry_count: 0 },
      ]);
    });

    expect(await getOrder(order.id)).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'refund_failed',
      refundedAt: null,
      availableActions: ['refund'],
    });
    await expect(refundRow(order.id)).resolves.toMatchObject({
      status: 'failed',
      attempts: 2,
      failureReason: PROVIDER_ERROR,
      completedAt: null,
    });
    expect(alerts()).toEqual([
      [
        `ALERT: refund of ${order.number} failed for good after 2 attempts: ` +
          `${PROVIDER_ERROR}. The customer can request it again.`,
      ],
    ]);
    await expect(refundEmails(order)).resolves.toEqual([]);

    // The provider is back; the customer asks again.
    provider.failing = false;
    await requestRefund(order.id);
    await untilRefunded(order.id);

    await expect(refundRow(order.id)).resolves.toMatchObject({
      status: 'succeeded',
      attempts: 3,
      failureReason: null,
      completedAt: expect.any(Date),
    });
    expect(provider.calls).toHaveLength(3);
    expect(alerts()).toHaveLength(1);
    await eventually(async () => {
      expect(await refundEmails(order)).toHaveLength(1);
    });
  });
});
