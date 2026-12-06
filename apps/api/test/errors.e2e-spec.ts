import type { ApiErrorBody } from '@orders/shared';
import request from 'supertest';
import { CatalogService } from '../src/modules/catalog/catalog.service.js';
import { createTestApp, type TestApp } from './support/test-app.js';
import { PRODUCT } from './support/seed-ids.js';

/** Every error response has the shared ApiErrorBody shape, whatever the cause. */
describe('error responses', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp((builder) =>
      builder.overrideProvider(CatalogService).useValue({
        list: () => Promise.reject(new Error('db password is hunter2')),
      }),
    );
  });

  afterAll(async () => {
    await t?.close();
  });

  const expectError = (res: request.Response, expected: ApiErrorBody) => {
    expect(res.status).toBe(expected.statusCode);
    expect(res.body).toEqual(expected);
  };

  it('domain error: unknown order', async () => {
    const id = '0193a000-0000-7000-8000-000000000000';
    expectError(await request(t.http).get(`/api/orders/${id}`), {
      statusCode: 404,
      code: 'ORDER_NOT_FOUND',
      message: `Order ${id} not found`,
    });
  });

  it('validation error: body, with a detail per field', async () => {
    const res = await request(t.http)
      .post('/api/orders/quote')
      .send({
        email: 'nope',
        items: [{ productId: PRODUCT.oakDesk, quantity: 0 }],
      });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('email: '),
    });
    expect((res.body as ApiErrorBody).details?.map((d) => d.path)).toEqual([
      'email',
      'items.0.quantity',
    ]);
  });

  it('validation error: query string', async () => {
    const res = await request(t.http).get('/api/orders?limit=0');

    expect(res.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      details: [{ path: 'limit', message: expect.any(String) }],
    });
  });

  it('malformed JSON body', async () => {
    const res = await request(t.http)
      .post('/api/orders/quote')
      .set('content-type', 'application/json')
      .send('{bad');

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('unknown route', async () => {
    expectError(await request(t.http).get('/api/nope'), {
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Cannot GET /api/nope',
    });
  });

  it('unexpected error: generic 500 without internals', async () => {
    expectError(await request(t.http).get('/api/products'), {
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });
});
