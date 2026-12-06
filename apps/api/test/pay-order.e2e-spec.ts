import type {
  ApiErrorBody,
  CreateOrderInput,
  OrderDetailDto,
  PayOrderInput,
} from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { CustomersService } from '../src/modules/customers/customers.service.js';
import { OrdersService } from '../src/modules/orders/orders.service.js';
import {
  pausePoint,
  until,
  untilAQueryWaitsForALock,
} from './support/concurrency.js';
import { minutesFromNow } from './support/fixtures.js';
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

  const pay = (
    orderId: string,
    outcome: PayOrderInput['outcome'],
    idempotencyKey: string = crypto.randomUUID(),
  ) =>
    request(t.http)
      .post(`/api/orders/${orderId}/payments`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ outcome });

  /** Runs expire() as the job does: in its own CLS context. */
  const expire = (orderId: string) =>
    t.app.get(ClsService).run(() => t.app.get(OrdersService).expire(orderId));

  const attempts = async (orderId: string) =>
    (
      await t.prisma.paymentAttempt.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((a) => a.outcome);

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
  describe('flows', () => {
    it('accepts a successful payment after a failed one', async () => {
      const order = await placeOrder({
        email: 'sean@example.ie',
        items: [{ productId: PRODUCT.laptop, quantity: 1 }],
        couponCode: 'TECH15',
      });
      const completedBefore = await completedCount('sean@example.ie');

      await pay(order.id, 'failure').expect(200);
      const res = await pay(order.id, 'success').expect(200);

      expect(res.body as OrderDetailDto).toMatchObject({
        paymentStatus: 'paid',
        paymentAttempts: [{ outcome: 'failure' }, { outcome: 'success' }],
      });
      await expect(coupon('TECH15')).resolves.toEqual({
        reservedByOrderId: null,
        redeemedByOrderId: order.id,
      });
      await expect(completedCount('sean@example.ie')).resolves.toBe(
        completedBefore + 1,
      );
      await expect(confirmationJobs(order.id)).resolves.toHaveLength(1);
    });

    describe('Idempotency-Key', () => {
      const mugOrder = () =>
        placeOrder({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
        });

      it('replays a repeated payment without paying again', async () => {
        const order = await mugOrder();
        const key = crypto.randomUUID();
        const completedBefore = await completedCount('bob@example.com');
        const first = await pay(order.id, 'success', key).expect(200);

        const repeat = await pay(order.id, 'success', key).expect(200);

        expect(first.headers['idempotent-replayed']).toBeUndefined();
        expect(repeat.headers['idempotent-replayed']).toBe('true');
        expect(repeat.body).toEqual(first.body);
        await expect(attempts(order.id)).resolves.toEqual(['success']);
        await expect(completedCount('bob@example.com')).resolves.toBe(
          completedBefore + 1,
        );
        await expect(confirmationJobs(order.id)).resolves.toHaveLength(1);
      });

      it('replays a repeated failed payment as one attempt', async () => {
        const order = await mugOrder();
        const key = crypto.randomUUID();

        await pay(order.id, 'failure', key).expect(200);
        await pay(order.id, 'failure', key).expect(200);

        await expect(attempts(order.id)).resolves.toEqual(['failure']);
      });

      it('records one attempt when the same payment arrives twice at once', async () => {
        const order = await mugOrder();
        const key = crypto.randomUUID();

        const responses = await Promise.all([
          pay(order.id, 'success', key),
          pay(order.id, 'success', key),
        ]);

        expect(responses.map((r) => r.status)).toEqual([200, 200]);
        expect(
          responses.filter((r) => r.headers['idempotent-replayed'] === 'true'),
        ).toHaveLength(1);
        await expect(attempts(order.id)).resolves.toEqual(['success']);
      });

      it('rejects the key with a different outcome or order (422)', async () => {
        const order = await mugOrder();
        const other = await mugOrder();
        const key = crypto.randomUUID();
        await pay(order.id, 'failure', key).expect(200);

        for (const res of [
          await pay(order.id, 'success', key),
          await pay(other.id, 'failure', key),
        ]) {
          expect(res.status).toBe(422);
          expect((res.body as ApiErrorBody).code).toBe(
            'IDEMPOTENCY_KEY_REUSED',
          );
        }
        await expect(attempts(order.id)).resolves.toEqual(['failure']);
        await expect(attempts(other.id)).resolves.toEqual([]);
      });
    });

    describe('after the payment window', () => {
      it('rejects a payment once expiresAt has passed, before the expiry job ran (409)', async () => {
        const order = await placeOrder({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.headphones, quantity: 1 }],
        });
        await t.prisma.order.update({
          where: { id: order.id },
          data: { expiresAt: minutesFromNow(-1) },
        });

        for (const outcome of ['success', 'failure'] as const) {
          const res = await pay(order.id, outcome).expect(409);
          expect(res.body as ApiErrorBody).toEqual({
            statusCode: 409,
            code: 'ORDER_EXPIRED',
            message: `Order ${order.id} was not paid within its payment window and is cancelled`,
          });
        }
        await expect(attempts(order.id)).resolves.toEqual([]);
        // Still unpaid: the expiry job will cancel it and release its stock.
        await expect(
          t.prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
        ).resolves.toMatchObject({ paymentStatus: 'pending' });
      });

      it('rejects a payment for an order that expired (409)', async () => {
        const order = await placeOrder({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.headphones, quantity: 1 }],
        });
        await t.prisma.order.update({
          where: { id: order.id },
          data: { expiresAt: minutesFromNow(-1) },
        });
        await expire(order.id);

        const res = await pay(order.id, 'success').expect(409);

        expect((res.body as ApiErrorBody).code).toBe('ORDER_EXPIRED');
        await expect(attempts(order.id)).resolves.toEqual([]);
      });
    });

    /**
     * A payment and the expiry job at the deadline. Each test pauses one side
     * inside its transaction (real code on both sides) so the race goes one way
     * every time; the compare-and-set on the order decides it.
     */
    describe('racing the expiry job: exactly one wins', () => {
      it('payment wins: the expiry job waits for it, then changes nothing', async () => {
        const order = await placeOrder({
          email: 'alice@example.com',
          items: [{ productId: PRODUCT.oakDesk, quantity: 1 }],
          couponCode: 'WELCOME10',
        });
        const deadline = new Date(Date.now() + 1_000);
        await t.prisma.order.update({
          where: { id: order.id },
          data: { expiresAt: deadline },
        });
        const deskAfterOrder = (
          await t.prisma.product.findUniqueOrThrow({
            where: { id: PRODUCT.oakDesk },
          })
        ).inStock;
        const abandonedBefore = (
          await t.prisma.customer.findUniqueOrThrow({
            where: { email: 'alice@example.com' },
          })
        ).abandonedOrdersCount;

        // Pause the payment after it marked the order paid, before it commits.
        const customers = t.app.get(CustomersService);
        const redeemCoupon = customers.redeemCoupon.bind(customers);
        const point = pausePoint();
        const spy = vi
          .spyOn(customers, 'redeemCoupon')
          .mockImplementationOnce(async (orderId) => {
            await point.pause();
            return redeemCoupon(orderId);
          });
        try {
          const payment = pay(order.id, 'success').then((r) => r);
          await point.reached;
          await until(deadline);
          const expiry = expire(order.id); // due now; blocks on the order row
          await untilAQueryWaitsForALock(t.prisma);
          point.release();

          expect((await payment).status).toBe(200);
          await expect(expiry).resolves.toBe(false);
        } finally {
          spy.mockRestore();
        }

        await expect(
          t.prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
        ).resolves.toMatchObject({ paymentStatus: 'paid' });
        await expect(coupon('WELCOME10')).resolves.toEqual({
          reservedByOrderId: null,
          redeemedByOrderId: order.id,
        });
        await expect(
          t.prisma.product.findUniqueOrThrow({
            where: { id: PRODUCT.oakDesk },
          }),
        ).resolves.toMatchObject({ inStock: deskAfterOrder });
        await expect(
          t.prisma.customer.findUniqueOrThrow({
            where: { email: 'alice@example.com' },
          }),
        ).resolves.toMatchObject({ abandonedOrdersCount: abandonedBefore });
      });

      it('expiry wins: a payment still in flight gets 409 and writes nothing', async () => {
        // A coupon of its own: earlier tests used up or hold the seeded ones.
        const bob = await t.prisma.customer.findUniqueOrThrow({
          where: { email: 'bob@example.com' },
        });
        await t.prisma.customerCoupon.create({
          data: { customerId: bob.id, code: 'RACE10', discountPercentage: 10 },
        });
        const order = await placeOrder({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.headphones, quantity: 1 }],
          couponCode: 'RACE10',
        });
        const deadline = new Date(Date.now() + 1_000);
        await t.prisma.order.update({
          where: { id: order.id },
          data: { expiresAt: deadline },
        });
        const completedBefore = await completedCount('bob@example.com');

        // Pause the payment before its compare-and-set, while the order is due.
        const orders = t.app.get(OrdersService);
        const findPaymentState = orders.findPaymentState.bind(orders);
        const point = pausePoint();
        const spy = vi
          .spyOn(orders, 'findPaymentState')
          .mockImplementationOnce(async (orderId) => {
            await point.pause();
            return findPaymentState(orderId);
          });
        try {
          const payment = pay(order.id, 'success').then((r) => r);
          await point.reached;
          await until(deadline);
          await expect(expire(order.id)).resolves.toBe(true);
          point.release();

          const res = await payment;
          expect(res.status).toBe(409);
          expect((res.body as ApiErrorBody).code).toBe('ORDER_EXPIRED');
        } finally {
          spy.mockRestore();
        }

        await expect(
          t.prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
        ).resolves.toMatchObject({ paymentStatus: 'expired' });
        await expect(attempts(order.id)).resolves.toEqual([]);
        await expect(coupon('RACE10')).resolves.toEqual({
          reservedByOrderId: null,
          redeemedByOrderId: null,
        });
        await expect(completedCount('bob@example.com')).resolves.toBe(
          completedBefore,
        );
        await expect(confirmationJobs(order.id)).resolves.toEqual([]);
      });
    });
  });
});
