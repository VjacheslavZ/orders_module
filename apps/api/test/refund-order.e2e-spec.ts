import type {
  ApiErrorBody,
  CreateOrderInput,
  OrderDetailDto,
} from '@orders/shared';
import request from 'supertest';
import { insertOrder, minutesFromNow } from './support/fixtures.js';
import { PRODUCT } from './support/seed-ids.js';
import { createTestApp, type TestApp } from './support/test-app.js';

/**
 * Requesting a refund. No worker runs here, so the queued `refund.process` jobs
 * stay queued and can be counted; processing is in refund-worker.e2e-spec.ts.
 */
describe('POST /api/orders/:orderId/refund', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const mug: CreateOrderInput = {
    email: 'bob@example.com',
    items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
  };

  const placeOrder = async (body: CreateOrderInput = mug) =>
    (await request(t.http).post('/api/orders').send(body).expect(201))
      .body as OrderDetailDto;

  const paidOrder = async (body: CreateOrderInput = mug) => {
    const order = await placeOrder(body);
    return (
      await request(t.http)
        .post(`/api/orders/${order.id}/payments`)
        .send({ outcome: 'success' })
        .expect(200)
    ).body as OrderDetailDto;
  };

  const refund = (orderId: string) =>
    request(t.http).post(`/api/orders/${orderId}/refund`);

  const refundRow = (orderId: string) =>
    t.prisma.refund.findUnique({
      where: { orderId },
      select: {
        amount: true,
        status: true,
        attempts: true,
        failureReason: true,
        completedAt: true,
      },
    });

  const refundJobs = async (orderId: string) =>
    (
      await t.prisma.$queryRaw<{ state: string }[]>`
        SELECT state::text FROM pgboss.job
        WHERE name = 'refund.process' AND data->>'orderId' = ${orderId}`
    ).map((j) => j.state);

  const paymentStatus = async (orderId: string) =>
    (
      await t.prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { paymentStatus: true },
      })
    ).paymentStatus;

  it('accepts the refund of a paid order: pending, refund row for the total, job queued (202)', async () => {
    const order = await paidOrder({
      email: 'alice@example.com',
      items: [{ productId: PRODUCT.oakDesk, quantity: 1 }],
      couponCode: 'FURNITURE20',
    });
    const customer = () =>
      t.prisma.customer.findUniqueOrThrow({
        where: { email: 'alice@example.com' },
        select: { completedOrdersCount: true, abandonedOrdersCount: true },
      });
    const countsBefore = await customer();

    const res = await refund(order.id).expect(202);

    expect(res.body as OrderDetailDto).toEqual({
      ...order,
      paymentStatus: 'refund_pending',
      availableActions: [],
    });
    await expect(refundRow(order.id)).resolves.toEqual({
      amount: order.total,
      status: 'pending',
      attempts: 0,
      failureReason: null,
      completedAt: null,
    });
    await expect(refundJobs(order.id)).resolves.toEqual(['created']);
    // Refunds do not change the customer's counters.
    await expect(customer()).resolves.toEqual(countsBefore);
  });

  it('changes nothing when asked again while the refund is pending (202)', async () => {
    const order = await paidOrder();
    const first = await refund(order.id).expect(202);
    const rowBefore = await refundRow(order.id);

    const again = await refund(order.id).expect(202);

    expect(again.body).toEqual(first.body);
    await expect(refundRow(order.id)).resolves.toEqual(rowBefore);
    await expect(refundJobs(order.id)).resolves.toEqual(['created']);
  });

  it('starts one refund when several requests arrive at once', async () => {
    const order = await paidOrder();

    const responses = await Promise.all([1, 2, 3].map(() => refund(order.id)));

    expect(responses.map((r) => r.status)).toEqual([202, 202, 202]);
    for (const r of responses) {
      expect((r.body as OrderDetailDto).paymentStatus).toBe('refund_pending');
    }
    await expect(refundJobs(order.id)).resolves.toEqual(['created']);
  });

  describe('an order that cannot be refunded (409), writing nothing', () => {
    it.each([
      ['awaiting payment', 'pending'],
      ['whose payment failed', 'failed'],
      ['that expired', 'expired'],
    ] as const)('rejects an order %s', async (_, status) => {
      const { id } =
        status === 'pending'
          ? await placeOrder()
          : await insertOrder(t.prisma, {
              paymentStatus: status,
              status: status === 'expired' ? 'cancelled' : 'awaiting_payment',
              expiresAt: minutesFromNow(status === 'expired' ? -1 : 10),
            });

      const res = await refund(id).expect(409);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 409,
        code: 'ORDER_NOT_PAID',
        message: `Order ${id} was never paid, so there is nothing to refund`,
      });
      await expect(paymentStatus(id)).resolves.toBe(status);
      await expect(refundRow(id)).resolves.toBeNull();
      await expect(refundJobs(id)).resolves.toEqual([]);
    });

    it('rejects an order that is already refunded', async () => {
      const { id } = await insertOrder(t.prisma, {
        status: 'refunded',
        paymentStatus: 'refunded',
        paidAt: new Date(),
      });

      const res = await refund(id).expect(409);

      expect((res.body as ApiErrorBody).code).toBe('ORDER_ALREADY_REFUNDED');
      await expect(paymentStatus(id)).resolves.toBe('refunded');
      await expect(refundJobs(id)).resolves.toEqual([]);
    });
  });

  it('returns 404 for an unknown order', async () => {
    const res = await refund('00000000-0000-4000-8000-000000000000').expect(
      404,
    );

    expect((res.body as ApiErrorBody).code).toBe('ORDER_NOT_FOUND');
  });

  it('accepts the refund again after it failed: refund row reset, new job (202)', async () => {
    const order = await paidOrder();
    await refund(order.id).expect(202);
    // What the dead-letter handler leaves behind (see refund-worker.e2e-spec.ts).
    await t.prisma.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'refund_failed' },
    });
    await t.prisma.refund.update({
      where: { orderId: order.id },
      data: { status: 'failed', attempts: 6, failureReason: 'Provider down' },
    });
    await t.prisma.$executeRaw`
      UPDATE pgboss.job SET state = 'failed'
      WHERE name = 'refund.process' AND data->>'orderId' = ${order.id}`;

    const res = await refund(order.id).expect(202);

    expect((res.body as OrderDetailDto).paymentStatus).toBe('refund_pending');
    await expect(refundRow(order.id)).resolves.toEqual({
      amount: order.total,
      status: 'pending',
      attempts: 6, // kept: the history of provider calls
      failureReason: null,
      completedAt: null,
    });
    await expect(refundJobs(order.id)).resolves.toEqual(['failed', 'created']);
  });
});
