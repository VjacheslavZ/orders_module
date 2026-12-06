import type {
  ApiErrorBody,
  CreateOrderInput,
  OrderDetailDto,
} from '@orders/shared';
import request, { type Response } from 'supertest';
import { OrdersService } from '../src/modules/orders/orders.service.js';
import { insertOrder } from './support/fixtures.js';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT } from './support/seed-ids.js';

/**
 * Races between orders. Two kinds of test:
 * - bursts: many requests at once, asserting only what must hold whatever the
 *   interleaving (one winner, no oversell, nothing half-written);
 * - forced interleavings: the test holds a row lock in its own transaction, waits
 *   until the request is blocked on it, then commits. This makes the request pass
 *   its checks and lose the race at the reservation, every time.
 */
describe('POST /api/orders under concurrency', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  /** Starts the request now (supertest is lazy until awaited). */
  const create = (body: CreateOrderInput): Promise<Response> =>
    request(t.http)
      .post('/api/orders')
      .send(body)
      .then((res) => res);

  const stockOf = async (productId: string) =>
    (await t.prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .inStock;

  const countExpireJobs = async () => {
    const [{ count }] = await t.prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pgboss.job WHERE name = 'order.expire'`;
    return count;
  };

  /** Orders, expiry jobs, the products' stock and reserved coupons. */
  const snapshot = async (productIds: string[]) => ({
    orders: await t.prisma.order.count(),
    jobs: await countExpireJobs(),
    stock: await Promise.all(productIds.map(stockOf)),
    reservedCoupons: await t.prisma.customerCoupon.count({
      where: { reservedByOrderId: { not: null } },
    }),
  });

  /** Resolves once some query in this database waits for a lock. */
  const untilAQueryWaitsForALock = async () => {
    for (let attempt = 0; attempt < 250; attempt++) {
      const [{ waiting }] = await t.prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('No query blocked on a lock within 5 s');
  };

  const statuses = (responses: Response[]) =>
    responses.map((r) => r.status).sort();

  describe('the last item', () => {
    it('is sold once when many orders race for it', async () => {
      expect(await stockOf(PRODUCT.officeChair)).toBe(1);
      const emails = [
        'alice@example.com',
        'bob@example.com',
        'alice@example.com',
        'bob@example.com',
        'alice@example.com',
      ];

      const responses = await Promise.all(
        emails.map((email) =>
          create({
            email,
            items: [{ productId: PRODUCT.officeChair, quantity: 1 }],
          }),
        ),
      );

      expect(statuses(responses)).toEqual([201, 409, 409, 409, 409]);
      for (const res of responses.filter((r) => r.status === 409)) {
        expect((res.body as ApiErrorBody).code).toBe('OUT_OF_STOCK');
      }
      await expect(stockOf(PRODUCT.officeChair)).resolves.toBe(0);
      await expect(
        t.prisma.orderItem.count({ where: { productId: PRODUCT.officeChair } }),
      ).resolves.toBe(1);
    });

    it('is not sold when another order takes it after the checks, and nothing is left behind', async () => {
      const desk = { productId: PRODUCT.oakDesk, quantity: 1 };
      const before = await snapshot([PRODUCT.coffeeMug]);
      let pending!: Promise<Response>;

      await t.prisma.$transaction(async (tx) => {
        // Another order takes the remaining desks but has not committed yet.
        await tx.product.update({
          where: { id: PRODUCT.oakDesk },
          data: { inStock: 0 },
        });
        // Sees the committed stock (5), passes its checks, reserves the mug
        // (products are reserved in id order), then blocks on the desk row.
        pending = create({
          email: 'bob@example.com',
          items: [{ productId: PRODUCT.coffeeMug, quantity: 3 }, desk],
        });
        await untilAQueryWaitsForALock();
      });

      const res = await pending;
      expect(res.status).toBe(409);
      expect(res.body as ApiErrorBody).toMatchObject({
        code: 'OUT_OF_STOCK',
        message: 'Not enough stock: Oak Desk',
        details: [{ path: 'items.1.productId', message: 'Only 0 in stock' }],
      });
      // The mug reservation was rolled back with the order.
      await expect(snapshot([PRODUCT.coffeeMug])).resolves.toEqual(before);
    });
  });

  describe('a coupon', () => {
    it('goes to one order when many orders race for it', async () => {
      const responses = await Promise.all(
        Array.from({ length: 4 }, () =>
          create({
            email: 'alice@example.com',
            items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
            couponCode: 'WELCOME10',
          }),
        ),
      );

      expect(statuses(responses)).toEqual([201, 409, 409, 409]);
      const winner = responses.find((r) => r.status === 201)!
        .body as OrderDetailDto;
      for (const res of responses.filter((r) => r.status === 409)) {
        expect((res.body as ApiErrorBody).code).toBe('COUPON_IN_USE');
      }
      await expect(
        t.prisma.customerCoupon.findFirstOrThrow({
          where: { code: 'WELCOME10' },
        }),
      ).resolves.toMatchObject({ reservedByOrderId: winner.id });
      await expect(
        t.prisma.order.count({ where: { couponCode: 'WELCOME10' } }),
      ).resolves.toBe(1);
    });

    it('is not taken when another order reserves it after the checks, and the order rolls back', async () => {
      const other = await insertOrder(t.prisma, {
        customerEmail: 'aoife@example.ie',
      });
      const before = await snapshot([PRODUCT.tableLamp]);
      let pending!: Promise<Response>;

      await t.prisma.$transaction(async (tx) => {
        await tx.customerCoupon.updateMany({
          where: { code: 'LOYAL25' },
          data: { reservedByOrderId: other.id },
        });
        // Passes its checks (the coupon looks free), reserves the lamp, inserts
        // the order, then blocks on the coupon row.
        pending = create({
          email: 'aoife@example.ie',
          items: [{ productId: PRODUCT.tableLamp, quantity: 2 }],
          couponCode: 'LOYAL25',
        });
        await untilAQueryWaitsForALock();
      });

      const res = await pending;
      expect(res.status).toBe(409);
      expect((res.body as ApiErrorBody).code).toBe('COUPON_IN_USE');
      await expect(snapshot([PRODUCT.tableLamp])).resolves.toEqual({
        ...before,
        reservedCoupons: before.reservedCoupons + 1, // the other order's hold
      });
    });
  });

  it('leaves no job behind when the transaction fails after queueing it', async () => {
    const orders = t.app.get(OrdersService);
    // getDetail() is the last step of create(), after the job is queued.
    const spy = vi
      .spyOn(orders, 'getDetail')
      .mockRejectedValueOnce(new Error('fails after the job was queued'));
    const before = await snapshot([PRODUCT.laptop]);

    try {
      await request(t.http)
        .post('/api/orders')
        .send({
          email: 'sean@example.ie',
          items: [{ productId: PRODUCT.laptop, quantity: 1 }],
          couponCode: 'TECH15',
        })
        .expect(500);
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }

    await expect(snapshot([PRODUCT.laptop])).resolves.toEqual(before);
  });

  it('never deadlocks when orders list the same products in opposite order', async () => {
    const mug = { productId: PRODUCT.coffeeMug, quantity: 1 };
    const headphones = { productId: PRODUCT.headphones, quantity: 1 };

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        create({
          email: 'bob@example.com',
          items: i % 2 ? [mug, headphones] : [headphones, mug],
        }),
      ),
    );

    expect(statuses(responses)).toEqual(Array(8).fill(201));
  });
});
