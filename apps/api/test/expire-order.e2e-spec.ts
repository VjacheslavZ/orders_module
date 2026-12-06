import type { CreateOrderInput, OrderDetailDto } from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { OrdersService } from '../src/modules/orders/orders.service.js';
import { minutesFromNow } from './support/fixtures.js';
import { PRODUCT } from './support/seed-ids.js';
import { createTestApp, type TestApp } from './support/test-app.js';

describe('OrdersService.expire', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  /** Runs expire() as a job does: in its own CLS context, outside any request. */
  const expire = (orderId: string) =>
    t.app.get(ClsService).run(() => t.app.get(OrdersService).expire(orderId));

  /** Places an order through the API, so stock and coupon are really reserved. */
  const placeOrder = async (body: CreateOrderInput) =>
    (await request(t.http).post('/api/orders').send(body).expect(201))
      .body as OrderDetailDto;

  const makeOverdue = (orderId: string) =>
    t.prisma.order.update({
      where: { id: orderId },
      data: { expiresAt: minutesFromNow(-1) },
    });

  const stockOf = async (productId: string) =>
    (await t.prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .inStock;

  const abandonedCount = async (email: string) =>
    (await t.prisma.customer.findUniqueOrThrow({ where: { email } }))
      .abandonedOrdersCount;

  /** Everything expire() may change for an order of this customer and these products. */
  const state = async (
    orderId: string,
    email: string,
    productIds: string[],
  ) => ({
    order: await t.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, paymentStatus: true, cancelledAt: true },
    }),
    stock: await Promise.all(productIds.map(stockOf)),
    abandoned: await abandonedCount(email),
    couponHeld: await t.prisma.customerCoupon.count({
      where: { reservedByOrderId: orderId },
    }),
  });

  it('cancels an overdue unpaid order and gives back its stock and coupon', async () => {
    const products = [PRODUCT.oakDesk, PRODUCT.coffeeMug];
    const stockBefore = await Promise.all(products.map(stockOf));
    const abandonedBefore = await abandonedCount('alice@example.com');
    const order = await placeOrder({
      email: 'alice@example.com',
      items: [
        { productId: PRODUCT.oakDesk, quantity: 1 },
        { productId: PRODUCT.coffeeMug, quantity: 3 },
      ],
      couponCode: 'FURNITURE20',
    });
    await makeOverdue(order.id);

    await expect(expire(order.id)).resolves.toBe(true);

    const after = await state(order.id, 'alice@example.com', products);
    expect(after).toEqual({
      order: {
        status: 'cancelled',
        paymentStatus: 'expired',
        cancelledAt: expect.any(Date),
      },
      stock: stockBefore,
      abandoned: abandonedBefore + 1,
      couponHeld: 0,
    });
    const detail = await request(t.http)
      .get(`/api/orders/${order.id}`)
      .expect(200);
    expect((detail.body as OrderDetailDto).availableActions).toEqual([]);
  });

  it('makes the released coupon usable by a new order', async () => {
    const body: CreateOrderInput = {
      email: 'aoife@example.ie',
      items: [{ productId: PRODUCT.tableLamp, quantity: 1 }],
      couponCode: 'LOYAL25',
    };
    const first = await placeOrder(body);
    await request(t.http).post('/api/orders').send(body).expect(409);
    await makeOverdue(first.id);

    await expire(first.id);

    const second = await placeOrder(body);
    expect(second.couponCode).toBe('LOYAL25');
  });

  it('gives back pre-ordered stock (below zero) too', async () => {
    const before = await stockOf(PRODUCT.laptop);
    const order = await placeOrder({
      email: 'sean@example.ie',
      items: [{ productId: PRODUCT.laptop, quantity: 2 }],
    });
    expect(await stockOf(PRODUCT.laptop)).toBe(before - 2);
    await makeOverdue(order.id);

    await expire(order.id);

    await expect(stockOf(PRODUCT.laptop)).resolves.toBe(before);
  });

  it('expires an order whose payment failed', async () => {
    const order = await placeOrder({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity: 1 }],
    });
    await t.prisma.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'failed', expiresAt: minutesFromNow(-1) },
    });

    await expect(expire(order.id)).resolves.toBe(true);
  });

  describe('changes nothing', () => {
    const headphones: CreateOrderInput = {
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity: 1 }],
    };

    it('before the payment window has passed', async () => {
      const order = await placeOrder(headphones);
      const before = await state(order.id, 'bob@example.com', [
        PRODUCT.headphones,
      ]);

      await expect(expire(order.id)).resolves.toBe(false);

      await expect(
        state(order.id, 'bob@example.com', [PRODUCT.headphones]),
      ).resolves.toEqual(before);
    });

    it('for a paid order, even past its window', async () => {
      const order = await placeOrder(headphones);
      await t.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: 'paid',
          status: 'confirmed',
          paidAt: new Date(),
          expiresAt: minutesFromNow(-1),
        },
      });
      const before = await state(order.id, 'bob@example.com', [
        PRODUCT.headphones,
      ]);

      await expect(expire(order.id)).resolves.toBe(false);

      await expect(
        state(order.id, 'bob@example.com', [PRODUCT.headphones]),
      ).resolves.toEqual(before);
    });

    it('when the order is expired again', async () => {
      const order = await placeOrder(headphones);
      await makeOverdue(order.id);
      await expire(order.id);
      const before = await state(order.id, 'bob@example.com', [
        PRODUCT.headphones,
      ]);

      await expect(expire(order.id)).resolves.toBe(false);

      await expect(
        state(order.id, 'bob@example.com', [PRODUCT.headphones]),
      ).resolves.toEqual(before);
    });

    it('for an unknown order', async () => {
      await expect(expire(crypto.randomUUID())).resolves.toBe(false);
    });
  });

  it('releases once when the job and the sweeper expire the order together', async () => {
    const stockBefore = await stockOf(PRODUCT.coffeeMug);
    const abandonedBefore = await abandonedCount('bob@example.com');
    const order = await placeOrder({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.coffeeMug, quantity: 2 }],
    });
    await makeOverdue(order.id);

    const results = await Promise.all([expire(order.id), expire(order.id)]);

    expect(results.sort()).toEqual([false, true]);
    await expect(stockOf(PRODUCT.coffeeMug)).resolves.toBe(stockBefore);
    await expect(abandonedCount('bob@example.com')).resolves.toBe(
      abandonedBefore + 1,
    );
  });
});
