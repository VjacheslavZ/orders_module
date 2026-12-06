import type { ProductDto } from '@orders/shared';
import request from 'supertest';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT } from './support/seed-ids.js';

describe('GET /api/products', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const list = async (query = '') => {
    const res = await request(t.http).get(`/api/products${query}`).expect(200);
    const products = res.body as ProductDto[];
    return new Map(products.map((p) => [p.id, p]));
  };

  it('lists every product with GBP prices by default', async () => {
    const products = await list();

    expect(products.size).toBe(7);
    expect(products.get(PRODUCT.oakDesk)).toEqual({
      id: PRODUCT.oakDesk,
      name: expect.any(String),
      shortDescription: expect.any(String),
      category: 'furniture',
      unitPriceNet: 24_999,
      currency: 'GBP',
      available: true,
    });
  });

  it('prices in the requested currency; a product without that price is unavailable', async () => {
    const gbp = await list('?currency=GBP');
    expect(gbp.get(PRODUCT.headphones)).toMatchObject({
      unitPriceNet: 7_999,
      available: true,
    });
    expect(gbp.get(PRODUCT.tableLamp)).toMatchObject({
      unitPriceNet: null,
      available: false,
    });

    const eur = await list('?currency=EUR');
    expect(eur.get(PRODUCT.oakDesk)).toMatchObject({
      unitPriceNet: 28_999,
      currency: 'EUR',
    });
    expect(eur.get(PRODUCT.headphones)).toMatchObject({
      unitPriceNet: null,
      available: false,
    });
    expect(eur.get(PRODUCT.tableLamp)).toMatchObject({
      unitPriceNet: 3_999,
      category: null,
      available: true,
    });
  });

  it('marks out-of-stock products available only when they may be sold out of stock', async () => {
    const products = await list();

    expect(products.get(PRODUCT.laptop)?.available).toBe(true);
    expect(products.get(PRODUCT.monitor)?.available).toBe(false);
  });

  it('rejects an unsupported currency', async () => {
    await request(t.http).get('/api/products?currency=USD').expect(400);
  });
});
