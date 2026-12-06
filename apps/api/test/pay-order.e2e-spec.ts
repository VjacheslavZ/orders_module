import type {
  ApiErrorBody,
  CreateOrderInput,
  OrderDetailDto,
  PayOrderInput,
} from '@orders/shared';
import request from 'supertest';
import { PRODUCT } from './support/seed-ids.js';
import { createTestApp, type TestApp } from './support/test-app.js';

describe('POST /api/orders/:orderId/payments', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const placeOrder = async (body: CreateOrderInput) =>
    (await request(t.http).post('/api/orders').send(body).expect(201))
      .body as OrderDetailDto;

  const pay = (orderId: string, outcome: PayOrderInput['outcome']) =>
    request(t.http)
      .post(`/api/orders/${orderId}/payments`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ outcome });

  const completedCount = async (email: string) =>
    (await t.prisma.customer.findUniqueOrThrow({ where: { email } }))
      .completedOrdersCount;

  const confirmationJobs = (orderId: string) =>
    t.prisma.$queryRaw<{ state: string }[]>`
      SELECT state::text FROM pgboss.job
      WHERE name = 'notification.order-confirmed' AND data->>'orderId' = ${orderId}`;

  const coupon = (code: string) =>
    t.prisma.customerCoupon.findFirstOrThrow({
      where: { code },
      select: { reservedByOrderId: true, redeemedByOrderId: true },
    });

  it('pays the order: confirmed, coupon used up, customer counted, email queued', async () => {
    const order = await placeOrder({
      email: 'alice@example.com',
      items: [{ productId: PRODUCT.oakDesk, quantity: 1 }],
      couponCode: 'FURNITURE20',
    });
    const completedBefore = await completedCount('alice@example.com');

    const res = await pay(order.id, 'success').expect(200);

    expect(res.body as OrderDetailDto).toMatchObject({
      id: order.id,
      status: 'confirmed',
      paymentStatus: 'paid',
      paidAt: expect.any(String),
      total: order.total,
      availableActions: ['refund'],
      paymentAttempts: [{ outcome: 'success' }],
    });
    await expect(coupon('FURNITURE20')).resolves.toEqual({
      reservedByOrderId: null,
      redeemedByOrderId: order.id,
    });
    await expect(completedCount('alice@example.com')).resolves.toBe(
      completedBefore + 1,
    );
    await expect(confirmationJobs(order.id)).resolves.toEqual([
      { state: 'created' },
    ]);
  });

  it('records a failed payment and keeps the order payable', async () => {
    const order = await placeOrder({
      email: 'aoife@example.ie',
      items: [{ productId: PRODUCT.tableLamp, quantity: 1 }],
      couponCode: 'LOYAL25',
    });
    const completedBefore = await completedCount('aoife@example.ie');

    const res = await pay(order.id, 'failure').expect(200);

    expect(res.body as OrderDetailDto).toMatchObject({
      status: 'awaiting_payment',
      paymentStatus: 'failed',
      paidAt: null,
      availableActions: ['pay'],
      paymentAttempts: [{ outcome: 'failure' }],
    });
    // Still reserved for this order, which can be paid until it expires.
    await expect(coupon('LOYAL25')).resolves.toEqual({
      reservedByOrderId: order.id,
      redeemedByOrderId: null,
    });
    await expect(completedCount('aoife@example.ie')).resolves.toBe(
      completedBefore,
    );
    await expect(confirmationJobs(order.id)).resolves.toEqual([]);
  });

  it('rejects paying an order that is already paid (409), writing nothing', async () => {
    const order = await placeOrder({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity: 1 }],
    });
    await pay(order.id, 'success').expect(200);
    const completedBefore = await completedCount('bob@example.com');

    for (const outcome of ['success', 'failure'] as const) {
      const res = await pay(order.id, outcome).expect(409);
      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 409,
        code: 'ORDER_ALREADY_PAID',
        message: `Order ${order.id} is already paid`,
      });
    }

    await expect(
      t.prisma.paymentAttempt.count({ where: { orderId: order.id } }),
    ).resolves.toBe(1);
    await expect(completedCount('bob@example.com')).resolves.toBe(
      completedBefore,
    );
    await expect(confirmationJobs(order.id)).resolves.toHaveLength(1);
  });

  it('returns 404 for an unknown order', async () => {
    const res = await pay(crypto.randomUUID(), 'success').expect(404);

    expect((res.body as ApiErrorBody).code).toBe('ORDER_NOT_FOUND');
  });

  it('rejects an outcome other than success or failure (400)', async () => {
    const order = await placeOrder({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
    });

    const res = await request(t.http)
      .post(`/api/orders/${order.id}/payments`)
      .send({ outcome: 'maybe' })
      .expect(400);

    expect((res.body as ApiErrorBody).code).toBe('VALIDATION_FAILED');
  });
});
