import type { QuoteDto } from '@orders/shared';
import request from 'supertest';
import { createTestApp, type TestApp } from './support/test-app.js';

describe('POST /api/orders/quote', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  it('prices a GB basket: category coupon, then 20% VAT, rounded per line', async () => {
    const res = await request(t.http)
      .post('/api/orders/quote')
      .send({
        email: 'Alice@Example.com',
        items: [
          { productId: 'prd_oak_desk', quantity: 1 },
          { productId: 'prd_coffee_mug', quantity: 2 },
        ],
        couponCode: 'furniture20',
      })
      .expect(200);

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
          productId: 'prd_oak_desk',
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
          productId: 'prd_coffee_mug',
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

  it('has no side effects', async () => {
    const stockBefore = await t.prisma.product.findUniqueOrThrow({
      where: { id: 'prd_office_chair' },
    });

    await request(t.http)
      .post('/api/orders/quote')
      .send({
        email: 'alice@example.com',
        items: [{ productId: 'prd_office_chair', quantity: 1 }],
        couponCode: 'WELCOME10',
      })
      .expect(200);

    await expect(t.prisma.order.count()).resolves.toBe(0);
    await expect(
      t.prisma.product.findUniqueOrThrow({ where: { id: 'prd_office_chair' } }),
    ).resolves.toMatchObject({ inStock: stockBefore.inStock });
    await expect(
      t.prisma.customerCoupon.findFirstOrThrow({
        where: { code: 'WELCOME10' },
      }),
    ).resolves.toMatchObject({ reservedByOrderId: null });
  });
});
