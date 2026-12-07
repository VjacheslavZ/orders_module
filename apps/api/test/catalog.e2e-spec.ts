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

  it('lists every product for UK delivery by default: GBP, including 20% VAT', async () => {
    const products = await list();

    expect(products.size).toBe(7);
    expect(products.get(PRODUCT.oakDesk)).toEqual({
      id: PRODUCT.oakDesk,
      name: expect.any(String),
      shortDescription: expect.any(String),
      category: 'furniture',
      deliveryCountry: 'GB',
      currency: 'GBP',
      vatRateBps: 2_000,
      unitPriceNet: 24_999,
      unitPriceGross: 29_999, // + 4999.8 VAT, rounded half up
      available: true,
    });
  });

  it('prices for the requested delivery country; a product without a price in its currency is unavailable', async () => {
    const gb = await list('?country=GB');
    expect(gb.get(PRODUCT.headphones)).toMatchObject({
      unitPriceNet: 7_999,
      unitPriceGross: 9_599,
      available: true,
    });
    expect(gb.get(PRODUCT.tableLamp)).toMatchObject({
      unitPriceNet: null,
      unitPriceGross: null,
      available: false,
    });

    const ie = await list('?country=IE');
    expect(ie.get(PRODUCT.oakDesk)).toMatchObject({
      deliveryCountry: 'IE',
      currency: 'EUR',
      vatRateBps: 2_300,
      unitPriceNet: 28_999,
      unitPriceGross: 35_669, // + 6669.77 VAT
    });
    expect(ie.get(PRODUCT.headphones)).toMatchObject({
      unitPriceNet: null,
      unitPriceGross: null,
      available: false,
    });
    expect(ie.get(PRODUCT.tableLamp)).toMatchObject({
      unitPriceNet: 3_999,
      unitPriceGross: 4_919,
      category: null,
      available: true,
    });
  });

  it('marks out-of-stock products available only when they may be sold out of stock', async () => {
    const products = await list();

    expect(products.get(PRODUCT.laptop)?.available).toBe(true);
    expect(products.get(PRODUCT.monitor)?.available).toBe(false);
  });

  it('rejects an unsupported delivery country', async () => {
    await request(t.http).get('/api/products?country=FR').expect(400);
  });
});
