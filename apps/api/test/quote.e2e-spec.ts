import type { ApiErrorBody, CreateOrderInput, QuoteDto } from '@orders/shared';
import request from 'supertest';
import { insertOrder } from './support/fixtures.js';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT, UNKNOWN_PRODUCT } from './support/seed-ids.js';

describe('POST /api/orders/quote', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const quote = (body: CreateOrderInput) =>
    request(t.http).post('/api/orders/quote').send(body);

  describe('pricing', () => {
    it('prices a GB basket: category coupon, then 20% VAT, rounded per line', async () => {
      const res = await quote({
        email: 'Alice@Example.com',
        items: [
          { productId: PRODUCT.oakDesk, quantity: 1 },
          { productId: PRODUCT.coffeeMug, quantity: 2 },
        ],
        couponCode: 'furniture20',
      }).expect(200);

      expect(res.body as QuoteDto).toEqual({
        deliveryCountry: 'GB',
        currency: 'GBP',
        vatRateBps: 2_000,
        couponCode: 'FURNITURE20',
        subtotalNet: 26_797,
        discountTotal: 5_000,
        vatTotal: 4_360,
        total: 26_157,
        lines: [
          {
            productId: PRODUCT.oakDesk,
            productName: expect.any(String),
            category: 'furniture',
            quantity: 1,
            unitPriceNet: 24_999,
            lineNet: 24_999,
            discount: 5_000, // 20% of 249.99 = 49.998
            vat: 4_000, // 20% of 199.99 = 39.998
            lineTotal: 23_999,
          },
          {
            productId: PRODUCT.coffeeMug,
            productName: expect.any(String),
            category: null, // not furniture: no discount
            quantity: 2,
            unitPriceNet: 899,
            lineNet: 1_798,
            discount: 0,
            vat: 360, // 20% of 17.98 = 3.596
            lineTotal: 2_158,
          },
        ],
      });
    });

    it('prices an IE basket in EUR with 23% VAT', async () => {
      const res = await quote({
        email: 'sean@example.ie',
        items: [
          // Out of stock, but may be sold out of stock (pre-order).
          { productId: PRODUCT.laptop, quantity: 1 },
          { productId: PRODUCT.tableLamp, quantity: 2 },
        ],
        couponCode: 'TECH15',
      }).expect(200);

      expect(res.body as QuoteDto).toMatchObject({
        deliveryCountry: 'IE',
        currency: 'EUR',
        vatRateBps: 2_300,
        couponCode: 'TECH15',
        subtotalNet: 112_898,
        discountTotal: 15_735,
        vatTotal: 22_348,
        total: 119_511,
        lines: [
          {
            productId: PRODUCT.laptop,
            unitPriceNet: 104_900,
            lineNet: 104_900,
            discount: 15_735, // 15% of 1049.00, electronics only
            vat: 20_508, // 23% of 891.65 = 205.0795
            lineTotal: 109_673,
          },
          {
            productId: PRODUCT.tableLamp,
            unitPriceNet: 3_999,
            lineNet: 7_998,
            discount: 0,
            vat: 1_840, // 23% of 79.98 = 18.3954
            lineTotal: 9_838,
          },
        ],
      });
    });

    it('prices a basket without a coupon', async () => {
      const res = await quote({
        email: 'bob@example.com',
        items: [{ productId: PRODUCT.headphones, quantity: 3 }],
      }).expect(200);

      expect(res.body as QuoteDto).toMatchObject({
        currency: 'GBP',
        couponCode: null,
        subtotalNet: 23_997,
        discountTotal: 0,
        vatTotal: 4_799, // 20% of 239.97 = 47.994
        total: 28_796,
      });
    });

    it('has no side effects', async () => {
      const ordersBefore = await t.prisma.order.count();
      const chairBefore = await t.prisma.product.findUniqueOrThrow({
        where: { id: PRODUCT.officeChair },
      });

      await quote({
        email: 'alice@example.com',
        items: [{ productId: PRODUCT.officeChair, quantity: 1 }],
        couponCode: 'WELCOME10',
      }).expect(200);

      await expect(t.prisma.order.count()).resolves.toBe(ordersBefore);
      await expect(
        t.prisma.product.findUniqueOrThrow({
          where: { id: PRODUCT.officeChair },
        }),
      ).resolves.toMatchObject({ inStock: chairBefore.inStock });
      await expect(
        t.prisma.customerCoupon.findFirstOrThrow({
          where: { code: 'WELCOME10' },
        }),
      ).resolves.toMatchObject({ reservedByOrderId: null });
    });
  });

  describe('customer and basket', () => {
    it('rejects an unknown customer (422)', async () => {
      const res = await quote({
        email: 'nobody@example.com',
        items: [{ productId: PRODUCT.oakDesk, quantity: 1 }],
      }).expect(422);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 422,
        code: 'CUSTOMER_NOT_FOUND',
        message: 'No customer with email nobody@example.com',
        details: [{ path: 'email', message: 'Unknown customer' }],
      });
    });

    it('rejects unknown products, naming every failing line (422)', async () => {
      const res = await quote({
        email: 'alice@example.com',
        items: [
          { productId: UNKNOWN_PRODUCT[0], quantity: 1 },
          { productId: PRODUCT.oakDesk, quantity: 1 },
          { productId: UNKNOWN_PRODUCT[1], quantity: 1 },
        ],
      }).expect(422);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 422,
        code: 'PRODUCT_NOT_FOUND',
        message: `Unknown products: ${UNKNOWN_PRODUCT[0]}, ${UNKNOWN_PRODUCT[1]}`,
        details: [
          { path: 'items.0.productId', message: 'Unknown product' },
          { path: 'items.2.productId', message: 'Unknown product' },
        ],
      });
    });

    it("rejects a product with no price in the customer's currency (422)", async () => {
      const res = await quote({
        email: 'sean@example.ie',
        items: [
          { productId: PRODUCT.tableLamp, quantity: 1 },
          { productId: PRODUCT.headphones, quantity: 1 }, // GBP only
        ],
      }).expect(422);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 422,
        code: 'PRODUCT_NOT_SOLD_IN_CURRENCY',
        message: 'Not sold in EUR: Wireless Headphones',
        details: [{ path: 'items.1.productId', message: 'Not sold in EUR' }],
      });
    });

    it('rejects lines with too little stock (409)', async () => {
      const res = await quote({
        email: 'alice@example.com',
        items: [
          { productId: PRODUCT.monitor, quantity: 1 }, // 0 left, no pre-order
          { productId: PRODUCT.officeChair, quantity: 2 }, // 1 left
        ],
      }).expect(409);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 409,
        code: 'OUT_OF_STOCK',
        message: 'Not enough stock: 27" Monitor, Ergonomic Office Chair',
        details: [
          { path: 'items.0.productId', message: 'Only 0 in stock' },
          { path: 'items.1.productId', message: 'Only 1 in stock' },
        ],
      });
    });

    it('rejects a product id that is not a UUID (400)', async () => {
      const res = await quote({
        email: 'alice@example.com',
        items: [{ productId: 'prd_oak_desk', quantity: 1 }],
      }).expect(400);

      expect(res.body as ApiErrorBody).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'items.0.productId: Must be a UUID',
        details: [{ path: 'items.0.productId', message: 'Must be a UUID' }],
      });
    });

    it('rejects the same product twice in one basket (400)', async () => {
      const res = await quote({
        email: 'alice@example.com',
        items: [
          { productId: PRODUCT.oakDesk, quantity: 1 },
          { productId: PRODUCT.oakDesk, quantity: 1 },
        ],
      }).expect(400);

      expect((res.body as ApiErrorBody).code).toBe('VALIDATION_FAILED');
    });
  });

  describe('coupon', () => {
    const desk = [{ productId: PRODUCT.oakDesk, quantity: 1 }];

    const couponError = async (
      body: CreateOrderInput,
      status: number,
      code: string,
      detail: string,
    ) => {
      const res = await quote(body).expect(status);
      expect(res.body as ApiErrorBody).toMatchObject({
        statusCode: status,
        code,
        details: [{ path: 'couponCode', message: detail }],
      });
    };

    it('rejects an expired coupon (422)', () =>
      couponError(
        { email: 'alice@example.com', items: desk, couponCode: 'SPRING15' },
        422,
        'COUPON_EXPIRED',
        'Expired',
      ));

    it('rejects a coupon that matches no line (422)', () =>
      couponError(
        {
          email: 'alice@example.com',
          items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }], // no category
          couponCode: 'FURNITURE20',
        },
        422,
        'COUPON_NOT_APPLICABLE',
        'Matches no item in the basket',
      ));

    it("rejects another customer's coupon as unknown (422)", () =>
      couponError(
        { email: 'alice@example.com', items: desk, couponCode: 'TECH15' },
        422,
        'COUPON_NOT_FOUND',
        'Unknown coupon',
      ));

    it('rejects a coupon redeemed by a paid order (422)', async () => {
      const order = await insertOrder(t.prisma, {
        customerEmail: 'bob@example.com',
        status: 'confirmed',
        paymentStatus: 'paid',
      });
      await t.prisma.customerCoupon.create({
        data: {
          customerId: order.customerId,
          code: 'USED10',
          discountPercentage: 10,
          redeemedByOrderId: order.id,
        },
      });

      await couponError(
        { email: 'bob@example.com', items: desk, couponCode: 'USED10' },
        422,
        'COUPON_ALREADY_USED',
        'Already used',
      );
    });

    it('rejects a coupon held by an unpaid order (409)', async () => {
      const order = await insertOrder(t.prisma, {
        customerEmail: 'bob@example.com',
      });
      await t.prisma.customerCoupon.create({
        data: {
          customerId: order.customerId,
          code: 'HELD10',
          discountPercentage: 10,
          reservedByOrderId: order.id,
        },
      });

      await couponError(
        { email: 'bob@example.com', items: desk, couponCode: 'HELD10' },
        409,
        'COUPON_IN_USE',
        'Held by an unpaid order',
      );
    });
  });
});
