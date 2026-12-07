import { Logger } from '@nestjs/common';
import { IDEMPOTENCY_KEY_HEADER, type OrderDetailDto } from '@orders/shared';
import request from 'supertest';
import {
  currentLogContext,
  type LogContext,
} from '../src/infrastructure/logging/log-context.js';
import { PRODUCT } from './support/seed-ids.js';

// Set before the app is imported: the configuration is read when its modules load.
const ALLOWED_ORIGIN = 'https://shop.example.test';
process.env.CORS_ORIGINS = ALLOWED_ORIGIN;
// A short payment window, so the order's expiry job runs while the test waits.
process.env.PAYMENT_WINDOW_SECONDS = '1';
const { createTestApp } = await import('./support/test-app.js');
const { startTestWorker } = await import('./support/test-worker.js');
type TestApp = Awaited<ReturnType<typeof createTestApp>>;
type TestWorker = Awaited<ReturnType<typeof startTestWorker>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Every `log()` line, with the request or job IDs the app logger would add to it. */
function recordLogs() {
  const lines: { message: string; ids: LogContext }[] = [];
  const spy = vi
    .spyOn(Logger.prototype, 'log')
    .mockImplementation((message: unknown) => {
      lines.push({ message: String(message), ids: currentLogContext() });
    });
  return { lines, restore: () => spy.mockRestore() };
}

/** Request IDs, logs tagged with request and job IDs, security headers and CORS. */
describe('HTTP hardening', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  const placeOrder = () =>
    request(t.http)
      .post('/api/orders')
      .set(IDEMPOTENCY_KEY_HEADER, crypto.randomUUID())
      .send({
        email: 'bob@example.com',
        items: [{ productId: PRODUCT.coffeeMug, quantity: 1 }],
      })
      .expect(201);

  describe('request IDs', () => {
    it('gives every request its own ID and sends it back', async () => {
      const first = await request(t.http)
        .get('/api/products?currency=GBP')
        .expect(200);
      const second = await request(t.http)
        .get('/api/products?currency=GBP')
        .expect(200);

      expect(first.headers['x-request-id']).toMatch(UUID);
      expect(second.headers['x-request-id']).toMatch(UUID);
      expect(first.headers['x-request-id']).not.toBe(
        second.headers['x-request-id'],
      );
    });

    it("keeps the client's ID when it is safe to log", async () => {
      const res = await request(t.http)
        .get('/api/products?currency=GBP')
        .set('X-Request-Id', 'trace-42.a:b')
        .expect(200);

      expect(res.headers['x-request-id']).toBe('trace-42.a:b');
    });

    it("replaces a client's ID that is not", async () => {
      const res = await request(t.http)
        .get('/api/products?currency=GBP')
        .set('X-Request-Id', `${'a'.repeat(200)}`)
        .expect(200);

      expect(res.headers['x-request-id']).toMatch(UUID);
    });

    it('tags every line logged while handling a request with its ID', async () => {
      const logs = recordLogs();
      let res: request.Response;
      try {
        res = await placeOrder();
      } finally {
        logs.restore();
      }
      const requestId = res.headers['x-request-id'];
      const order = res.body as OrderDetailDto;

      const lines = logs.lines.filter(
        (l) => 'requestId' in l.ids && l.ids.requestId === requestId,
      );
      expect(lines.map((l) => l.message)).toEqual([
        expect.stringMatching(/^Queued order\.expire job [\w-]+$/),
        expect.stringMatching(/^POST \/api\/orders 201 \d+ms$/),
      ]);
      // Only this request's lines carry its ID.
      expect(
        logs.lines.filter((l) => l.message.startsWith('POST /api/orders')),
      ).toHaveLength(1);
      expect(order.number).toMatch(/^ORD-/);
    });

    it('logs a response sent before the request reaches the app with its ID too', async () => {
      const logs = recordLogs();
      let res: request.Response;
      try {
        // A CORS preflight: the CORS middleware answers it, before the CLS middleware runs.
        res = await request(t.http)
          .options('/api/orders')
          .set('Origin', ALLOWED_ORIGIN)
          .set('Access-Control-Request-Method', 'POST')
          .expect(204);
      } finally {
        logs.restore();
      }
      expect(logs.lines).toContainEqual({
        message: expect.stringMatching(/^OPTIONS \/api\/orders 204 \d+ms$/),
        ids: { requestId: res.headers['x-request-id'] },
      });
    });

    it('does not log health checks', async () => {
      const logs = recordLogs();
      try {
        await request(t.http).get('/api/health').expect(200);
      } finally {
        logs.restore();
      }
      expect(logs.lines.map((l) => l.message)).not.toContainEqual(
        expect.stringContaining('/api/health'),
      );
    });
  });

  describe('security headers', () => {
    it.each([
      ['a normal response', '/api/products?currency=GBP', 200],
      ['a 404', '/api/no-such-route', 404],
      ['a validation error', '/api/products?currency=XYZ', 400],
    ])('are set on %s', async (_, path, status) => {
      const res = await request(t.http).get(path).expect(status);

      expect(res.headers).toMatchObject({
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
        'strict-transport-security': expect.stringContaining('max-age='),
        'content-security-policy':
          expect.stringContaining("default-src 'self'"),
        'referrer-policy': 'no-referrer',
      });
      expect(res.headers).not.toHaveProperty('x-powered-by');
    });
  });

  describe('CORS', () => {
    it('allows the listed origin, with the headers the web app sends', async () => {
      const preflight = await request(t.http)
        .options('/api/orders')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set(
          'Access-Control-Request-Headers',
          `content-type,${IDEMPOTENCY_KEY_HEADER}`,
        )
        .expect(204);

      expect(preflight.headers['access-control-allow-origin']).toBe(
        ALLOWED_ORIGIN,
      );
      expect(preflight.headers['access-control-allow-methods']).toBe(
        'GET,POST',
      );
      expect(
        preflight.headers['access-control-allow-headers']?.toLowerCase(),
      ).toContain(IDEMPOTENCY_KEY_HEADER);

      const res = await request(t.http)
        .get('/api/products?currency=GBP')
        .set('Origin', ALLOWED_ORIGIN)
        .expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
      // So a script on that origin can read the request ID.
      expect(res.headers['access-control-expose-headers']).toBe('X-Request-Id');
    });

    it('does not allow any other origin', async () => {
      const preflight = await request(t.http)
        .options('/api/orders')
        .set('Origin', 'https://evil.example.test')
        .set('Access-Control-Request-Method', 'POST');
      const res = await request(t.http)
        .get('/api/products?currency=GBP')
        .set('Origin', 'https://evil.example.test');

      expect(preflight.headers).not.toHaveProperty(
        'access-control-allow-origin',
      );
      expect(res.headers).not.toHaveProperty('access-control-allow-origin');
    });
  });

  // Last: closing the worker (a second Nest app in this process) shuts down the CLS
  // plugins the API shares with it, so no request may follow.
  describe('job IDs', () => {
    let worker: TestWorker;

    beforeAll(async () => {
      worker = await startTestWorker();
    });

    afterAll(async () => {
      await worker?.close();
    });

    it("tags the job's lines with its queue and ID, the one the request logged", async () => {
      const logs = recordLogs();
      try {
        const res = await placeOrder();
        const queued = logs.lines.find(
          (l) =>
            'requestId' in l.ids &&
            l.ids.requestId === res.headers['x-request-id'] &&
            l.message.startsWith('Queued order.expire job'),
        );
        const jobId = queued!.message.split(' ').at(-1)!;

        // The order expires after its 1-second window: the worker runs the job.
        await vi.waitFor(
          () => {
            const jobLines = logs.lines.filter(
              (l) => 'jobId' in l.ids && l.ids.jobId === jobId,
            );
            // Its handler's own lines (e.g. "Expired order ...") carry the IDs too.
            expect(jobLines.length).toBeGreaterThanOrEqual(2);
            expect(jobLines.at(0)!.message).toBe('Job started');
            expect(jobLines.at(-1)!.message).toMatch(/^Job done in \d+ms$/);
            for (const line of jobLines)
              expect(line.ids).toEqual({ queue: 'order.expire', jobId });
          },
          { timeout: 15_000, interval: 200 },
        );
      } finally {
        logs.restore();
      }
    });
  });
});
