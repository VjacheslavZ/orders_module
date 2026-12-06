import type {
  ApiErrorBody,
  CreateOrderInput,
  OrderDetailDto,
  QuoteDto,
} from '@orders/shared';
import request from 'supertest';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT, UNKNOWN_PRODUCT } from './support/seed-ids.js';

const PAYMENT_WINDOW_MS = 600_000; // PAYMENT_WINDOW_SECONDS in test/setup-database.ts

describe('POST /api/orders', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const create = (body: CreateOrderInput, idempotencyKey?: string) => {
    const req = request(t.http).post('/api/orders');
    if (idempotencyKey !== undefined)
      req.set('Idempotency-Key', idempotencyKey);
    return req.send(body);
  };

  const stockOf = async (productId: string) =>
    (await t.prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .inStock;

  const expireJobs = (orderId?: string) =>
    t.prisma.$queryRaw<{ data: { orderId: string }; start_after: Date }[]>`
      SELECT data, start_after FROM pgboss.job
      WHERE name = 'order.expire'
        AND (${orderId ?? null}::text IS NULL OR data->>'orderId' = ${orderId ?? null})`;

  /** Orders, expiry jobs and the given products' stock, to check a request wrote nothing. */
  const snapshot = async (productIds: string[]) => ({
    orders: await t.prisma.order.count(),
    jobs: (await expireJobs()).length,
    stock: await Promise.all(productIds.map(stockOf)),
  });

  it('places the order: priced as quoted, stock and coupon reserved, expiry queued', async () => {
    const body: CreateOrderInput = {
      email: 'alice@example.com',
      items: [
        { productId: PRODUCT.oakDesk, quantity: 1 },
        { productId: PRODUCT.coffeeMug, quantity: 2 },
      ],
      couponCode: 'furniture20',
    };
    const quoted = (
      await request(t.http).post('/api/orders/quote').send(body).expect(200)
    ).body as QuoteDto;
    const [deskBefore, mugBefore] = [
      await stockOf(PRODUCT.oakDesk),
      await stockOf(PRODUCT.coffeeMug),
    ];

    const before = Date.now();
    const res = await create(body).expect(201);
    const order = res.body as OrderDetailDto;

    expect(order).toMatchObject({
      id: expect.any(String),
      number: expect.stringMatching(/^ORD-\d{6}$/),
      customerEmail: 'alice@example.com',
      status: 'awaiting_payment',
      paymentStatus: 'pending',
      deliveryCountry: quoted.deliveryCountry,
      currency: quoted.currency,
      vatRateBps: quoted.vatRateBps,
      couponCode: 'FURNITURE20',
      subtotalNet: quoted.subtotalNet,
      discountTotal: quoted.discountTotal,
      vatTotal: quoted.vatTotal,
      total: quoted.total,
      paidAt: null,
      paymentAttempts: [],
      availableActions: ['pay'],
    });
    const byProduct = (a: { productId: string }, b: { productId: string }) =>
      a.productId.localeCompare(b.productId);
    expect([...order.lines].sort(byProduct)).toEqual(
      [...quoted.lines].sort(byProduct),
    );

    const expiresAt = new Date(order.expiresAt).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + PAYMENT_WINDOW_MS);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + PAYMENT_WINDOW_MS);

    await expect(stockOf(PRODUCT.oakDesk)).resolves.toBe(deskBefore - 1);
    await expect(stockOf(PRODUCT.coffeeMug)).resolves.toBe(mugBefore - 2);
    await expect(
      t.prisma.customerCoupon.findFirstOrThrow({
        where: { code: 'FURNITURE20' },
      }),
    ).resolves.toMatchObject({ reservedByOrderId: order.id });

    const jobs = await expireJobs(order.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].start_after.getTime()).toBe(expiresAt);

    const detail = await request(t.http)
      .get(`/api/orders/${order.id}`)
      .expect(200);
    expect(detail.body).toEqual(order);
  });

  it('sells a product that may be sold out of stock', async () => {
    const res = await create({
      email: 'sean@example.ie',
      items: [{ productId: PRODUCT.laptop, quantity: 1 }], // 0 in stock, pre-order
    }).expect(201);

    expect((res.body as OrderDetailDto).couponCode).toBeNull();
  });

  it('rejects the order for the last item once it is taken (409), writing nothing', async () => {
    const chair = [{ productId: PRODUCT.officeChair, quantity: 1 }];
    await create({ email: 'bob@example.com', items: chair }).expect(201);
    const before = await snapshot([PRODUCT.officeChair]);

    const res = await create({ email: 'bob@example.com', items: chair }).expect(
      409,
    );

    expect(res.body as ApiErrorBody).toMatchObject({
      code: 'OUT_OF_STOCK',
      details: [{ path: 'items.0.productId', message: 'Only 0 in stock' }],
    });
    await expect(snapshot([PRODUCT.officeChair])).resolves.toEqual(before);
  });

  it('rejects a coupon held by another unpaid order (409), writing nothing', async () => {
    const body: CreateOrderInput = {
      email: 'aoife@example.ie',
      items: [{ productId: PRODUCT.tableLamp, quantity: 1 }],
      couponCode: 'LOYAL25',
    };
    await create(body).expect(201);
    const before = await snapshot([PRODUCT.tableLamp]);

    const res = await create(body).expect(409);

    expect((res.body as ApiErrorBody).code).toBe('COUPON_IN_USE');
    await expect(snapshot([PRODUCT.tableLamp])).resolves.toEqual(before);
  });

  it('rejects an invalid basket with the quote errors (422), writing nothing', async () => {
    const before = await snapshot([PRODUCT.oakDesk]);

    const res = await create({
      email: 'alice@example.com',
      items: [
        { productId: PRODUCT.oakDesk, quantity: 1 },
        { productId: UNKNOWN_PRODUCT[0], quantity: 1 },
      ],
    }).expect(422);

    expect((res.body as ApiErrorBody).code).toBe('PRODUCT_NOT_FOUND');
    await expect(snapshot([PRODUCT.oakDesk])).resolves.toEqual(before);
  });
  describe('Idempotency-Key', () => {
    const headphones = (quantity = 1): CreateOrderInput => ({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity }],
    });

    it('returns the same order for a repeat, placing it once', async () => {
      const key = crypto.randomUUID();
      const first = await create(headphones(), key).expect(201);
      const before = await snapshot([PRODUCT.headphones]);

      const repeat = await create(headphones(), key).expect(201);

      expect(first.headers['idempotent-replayed']).toBeUndefined();
      expect(repeat.headers['idempotent-replayed']).toBe('true');
      expect(repeat.body).toEqual(first.body);
      await expect(snapshot([PRODUCT.headphones])).resolves.toEqual(before);
    });

    it('treats a request that differs only in form as a repeat', async () => {
      const key = crypto.randomUUID();
      const first = await create(
        {
          email: 'alice@example.com',
          items: [
            { productId: PRODUCT.coffeeMug, quantity: 1 },
            { productId: PRODUCT.oakDesk, quantity: 1 },
          ],
          couponCode: 'WELCOME10',
        },
        key,
      ).expect(201);

      const repeat = await create(
        {
          email: ' ALICE@example.com ',
          items: [
            { productId: PRODUCT.oakDesk, quantity: 1 },
            { productId: PRODUCT.coffeeMug, quantity: 1 },
          ],
          couponCode: ' welcome10 ',
        },
        key,
      ).expect(201);

      expect(repeat.headers['idempotent-replayed']).toBe('true');
      expect((repeat.body as OrderDetailDto).id).toBe(
        (first.body as OrderDetailDto).id,
      );
    });

    it('rejects the same key with a different request (422), writing nothing', async () => {
      const key = crypto.randomUUID();
      await create(headphones(1), key).expect(201);
      const before = await snapshot([PRODUCT.headphones]);

      const res = await create(headphones(2), key).expect(422);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 422,
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: expect.any(String),
        details: [
          {
            path: 'idempotency-key',
            message: 'Already used for a different request',
          },
        ],
      });
      await expect(snapshot([PRODUCT.headphones])).resolves.toEqual(before);
    });

    it('lets a key be reused, with any request, after its attempt failed', async () => {
      const key = crypto.randomUUID();
      await create(
        {
          email: 'bob@example.com',
          items: [{ productId: UNKNOWN_PRODUCT[0], quantity: 1 }],
        },
        key,
      ).expect(422);

      const res = await create(headphones(), key).expect(201);

      expect(res.headers['idempotent-replayed']).toBeUndefined();
    });

    it('places one order when two requests with the same key arrive together', async () => {
      const key = crypto.randomUUID();
      const before = await snapshot([PRODUCT.headphones]);

      const responses = await Promise.all([
        create(headphones(), key),
        create(headphones(), key),
      ]);

      expect(responses.map((r) => r.status)).toEqual([201, 201]);
      const [a, b] = responses.map((r) => r.body as OrderDetailDto);
      expect(a.id).toBe(b.id);
      expect(
        responses.filter((r) => r.headers['idempotent-replayed'] === 'true'),
      ).toHaveLength(1);
      await expect(snapshot([PRODUCT.headphones])).resolves.toEqual({
        orders: before.orders + 1,
        jobs: before.jobs + 1,
        stock: [before.stock[0] - 1],
      });
    });

    it.each([
      ['blank', '   '],
      ['longer than 255 characters', 'k'.repeat(256)],
    ])('rejects a %s key (400)', async (_, key) => {
      const res = await create(headphones(), key).expect(400);

      expect(res.body as ApiErrorBody).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: 'idempotency-key' }],
      });
    });
  });
});
