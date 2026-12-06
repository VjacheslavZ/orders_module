import type { OrderDetailDto, OrderSummaryDto, Page } from '@orders/shared';
import request from 'supertest';
import { insertOrder, minutesFromNow } from './support/fixtures.js';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT } from './support/seed-ids.js';

describe('order read endpoints', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(async () => {
    await t.prisma.order.deleteMany();
  });

  afterAll(async () => {
    await t?.close();
  });

  const listOrders = async (query = '') =>
    (await request(t.http).get(`/api/orders${query}`).expect(200))
      .body as Page<OrderSummaryDto>;

  describe('GET /api/orders', () => {
    it('returns an empty page when there are no orders', async () => {
      await expect(listOrders()).resolves.toEqual({
        items: [],
        nextCursor: null,
      });
    });

    it('lists orders newest first as summaries', async () => {
      const older = await insertOrder(t.prisma, {
        createdAt: minutesFromNow(-5),
      });
      const newer = await insertOrder(t.prisma);

      const page = await listOrders();

      expect(page.items.map((o) => o.id)).toEqual([newer.id, older.id]);
      expect(page.items[0]).toEqual({
        id: newer.id,
        number: expect.stringMatching(/^ORD-\d{6}$/),
        customerEmail: 'alice@example.com',
        status: 'awaiting_payment',
        paymentStatus: 'pending',
        currency: 'GBP',
        total: 29_999,
        createdAt: newer.createdAt.toISOString(),
      });
    });

    it('filters by customer email, case-insensitively', async () => {
      await insertOrder(t.prisma, { customerEmail: 'alice@example.com' });
      const sean = await insertOrder(t.prisma, {
        customerEmail: 'sean@example.ie',
      });

      const page = await listOrders('?email=SEAN@Example.ie');

      expect(page.items.map((o) => o.id)).toEqual([sean.id]);
    });

    it('pages with a cursor', async () => {
      const ids: string[] = [];
      for (const minutesAgo of [3, 2, 1]) {
        const order = await insertOrder(t.prisma, {
          createdAt: minutesFromNow(-minutesAgo),
        });
        ids.unshift(order.id); // newest first
      }

      const first = await listOrders('?limit=2');
      expect(first.items.map((o) => o.id)).toEqual(ids.slice(0, 2));
      expect(first.nextCursor).toBe(ids[1]);

      const second = await listOrders(`?limit=2&cursor=${first.nextCursor}`);
      expect(second.items.map((o) => o.id)).toEqual(ids.slice(2));
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      '?limit=0',
      '?limit=101',
      '?email=not-an-email',
      '?cursor=not-a-uuid',
    ])('rejects an invalid query (%s)', async (query) => {
      await request(t.http).get(`/api/orders${query}`).expect(400);
    });
  });

  describe('GET /api/orders/:id', () => {
    const getOrder = async (id: string) =>
      (await request(t.http).get(`/api/orders/${id}`).expect(200))
        .body as OrderDetailDto;

    it('returns the order with its lines, totals and payment state', async () => {
      const order = await insertOrder(t.prisma);

      const detail = await getOrder(order.id);

      expect(detail).toMatchObject({
        id: order.id,
        deliveryCountry: 'GB',
        currency: 'GBP',
        vatRateBps: 2_000,
        couponCode: null,
        subtotalNet: 24_999,
        discountTotal: 0,
        vatTotal: 5_000,
        total: 29_999,
        expiresAt: order.expiresAt.toISOString(),
        paidAt: null,
        refundedAt: null,
        paymentAttempts: [],
      });
      expect(detail.lines).toEqual([
        {
          productId: PRODUCT.oakDesk,
          productName: 'Oak desk',
          category: 'furniture',
          quantity: 1,
          unitPriceNet: 24_999,
          lineNet: 24_999,
          discount: 0,
          vat: 5_000,
          lineTotal: 29_999,
        },
      ]);
    });

    it('offers only the actions the payment status allows', async () => {
      const unpaid = await insertOrder(t.prisma);
      const overdue = await insertOrder(t.prisma, {
        expiresAt: minutesFromNow(-1),
      });
      const paid = await insertOrder(t.prisma, {
        status: 'confirmed',
        paymentStatus: 'paid',
        paidAt: new Date(),
      });

      expect((await getOrder(unpaid.id)).availableActions).toEqual(['pay']);
      expect((await getOrder(overdue.id)).availableActions).toEqual([]);
      expect((await getOrder(paid.id)).availableActions).toEqual(['refund']);
    });

    it('rejects an id that is not a UUID before it reaches the database', async () => {
      const res = await request(t.http)
        .get('/api/orders/not-a-uuid')
        .expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'id: Must be a UUID',
        details: [{ path: 'id', message: 'Must be a UUID' }],
      });
    });

    it('returns 404 for an unknown order', async () => {
      await request(t.http)
        .get('/api/orders/0193a000-0000-7000-8000-000000000000')
        .expect(404);
    });
  });
});
