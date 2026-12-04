import type { ProductDto } from '@orders/shared';
import request from 'supertest';
import { createTestApp, type TestApp } from './support/test-app.js';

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
    expect(products.get('prd_oak_desk')).toEqual({
      id: 'prd_oak_desk',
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
    expect(gbp.get('prd_headphones')).toMatchObject({
      unitPriceNet: 7_999,
      available: true,
    });
    expect(gbp.get('prd_table_lamp')).toMatchObject({
      unitPriceNet: null,
      available: false,
    });

    const eur = await list('?currency=EUR');
    expect(eur.get('prd_oak_desk')).toMatchObject({
      unitPriceNet: 28_999,
      currency: 'EUR',
    });
    expect(eur.get('prd_headphones')).toMatchObject({
      unitPriceNet: null,
      available: false,
    });
    expect(eur.get('prd_table_lamp')).toMatchObject({
      unitPriceNet: 3_999,
      category: null,
      available: true,
    });
  });

  it('marks out-of-stock products available only when they may be sold out of stock', async () => {
    const products = await list();

    expect(products.get('prd_laptop_14')?.available).toBe(true);
    expect(products.get('prd_monitor_27')?.available).toBe(false);
  });

  it('rejects an unsupported currency', async () => {
    await request(t.http).get('/api/products?currency=USD').expect(400);
  });
});
