import {
  Queues,
  type CreateOrderInput,
  type OrderDetailDto,
} from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { QueueService } from '../src/infrastructure/queue/queue.service.js';
import { PRODUCT } from './support/seed-ids.js';

// A short payment window for this file only. Set before the app is imported: the
// configuration is read when its modules load (each test file has its own).
process.env.PAYMENT_WINDOW_SECONDS = '2';
const { createTestApp } = await import('./support/test-app.js');
const { startTestWorker } = await import('./support/test-worker.js');
type TestApp = Awaited<ReturnType<typeof createTestApp>>;
type TestWorker = Awaited<ReturnType<typeof startTestWorker>>;

/** Expiry end to end: the API places orders, the real worker expires them. */
describe('order expiry through the worker', () => {
  let t: TestApp;
  let worker: TestWorker;

  beforeAll(async () => {
    t = await createTestApp();
    worker = await startTestWorker();
  });

  afterAll(async () => {
    await worker?.close();
    await t?.close();
  });

  const placeOrder = async (body: CreateOrderInput) =>
    (await request(t.http).post('/api/orders').send(body).expect(201))
      .body as OrderDetailDto;

  const orderStatus = async (orderId: string) =>
    t.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, paymentStatus: true },
    });

  const untilExpired = (orderId: string) =>
    vi.waitFor(
      async () => {
        expect(await orderStatus(orderId)).toEqual({
          status: 'cancelled',
          paymentStatus: 'expired',
        });
      },
      { timeout: 15_000, interval: 200 },
    );

  const expireJobs = (orderId: string) =>
    t.prisma.$queryRaw<{ state: string }[]>`
      SELECT state::text FROM pgboss.job
      WHERE name = 'order.expire' AND data->>'orderId' = ${orderId}
      ORDER BY created_on`;

  const untilJobsDone = (orderId: string, count: number) =>
    vi.waitFor(
      async () => {
        const states = (await expireJobs(orderId)).map((j) => j.state);
        expect(states).toEqual(Array(count).fill('completed'));
      },
      { timeout: 15_000, interval: 200 },
    );

  /** Stock, held coupons and abandoned count that expiry changes. */
  const reservations = async (email: string, productIds: string[]) => ({
    stock: await Promise.all(
      productIds.map(
        async (id) =>
          (await t.prisma.product.findUniqueOrThrow({ where: { id } })).inStock,
      ),
    ),
    heldCoupons: await t.prisma.customerCoupon.count({
      where: { customer: { email }, reservedByOrderId: { not: null } },
    }),
    abandoned: (await t.prisma.customer.findUniqueOrThrow({ where: { email } }))
      .abandonedOrdersCount,
  });

  it('expires an unpaid order when its payment window ends, by its delayed job', async () => {
    const products = [PRODUCT.oakDesk, PRODUCT.coffeeMug];
    const before = await reservations('alice@example.com', products);
    const order = await placeOrder({
      email: 'alice@example.com',
      items: [
        { productId: PRODUCT.oakDesk, quantity: 1 },
        { productId: PRODUCT.coffeeMug, quantity: 2 },
      ],
      couponCode: 'FURNITURE20',
    });
    expect(
      new Date(order.expiresAt).getTime() - Date.now(),
    ).toBeLessThanOrEqual(2_000);
    await expect(orderStatus(order.id)).resolves.toMatchObject({
      paymentStatus: 'pending',
    });

    await untilExpired(order.id);

    await untilJobsDone(order.id, 1);
    await expect(reservations('alice@example.com', products)).resolves.toEqual({
      ...before,
      abandoned: before.abandoned + 1,
    });
    const detail = await request(t.http)
      .get(`/api/orders/${order.id}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'expired',
      availableActions: [],
    });
  });

  it('expires an order whose delayed job was lost, through the sweeper', async () => {
    const before = await reservations('bob@example.com', [PRODUCT.headphones]);
    const order = await placeOrder({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity: 1 }],
    });
    // Lose the delayed job before it can run.
    await t.prisma
      .$executeRaw`DELETE FROM pgboss.job WHERE name = 'order.expire' AND data->>'orderId' = ${order.id}`;
    await t.prisma.order.update({
      where: { id: order.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    // What the every-minute cron does, without waiting for the next minute.
    await sendSweep();

    await untilExpired(order.id);
    await untilJobsDone(order.id, 1);
    await expect(
      reservations('bob@example.com', [PRODUCT.headphones]),
    ).resolves.toEqual({ ...before, abandoned: before.abandoned + 1 });
  });

  it('expires an order once, however many times its expiry runs', async () => {
    const before = await reservations('aoife@example.ie', [PRODUCT.tableLamp]);
    const order = await placeOrder({
      email: 'aoife@example.ie',
      items: [{ productId: PRODUCT.tableLamp, quantity: 2 }],
      couponCode: 'LOYAL25',
    });
    await untilExpired(order.id);
    await untilJobsDone(order.id, 1);

    // Duplicate deliveries of the job (at-least-once) and a sweeper run.
    await sendExpire(order.id);
    await sendExpire(order.id);
    await sendSweep();

    await untilJobsDone(order.id, 3);
    await expect(orderStatus(order.id)).resolves.toEqual({
      status: 'cancelled',
      paymentStatus: 'expired',
    });
    await expect(
      reservations('aoife@example.ie', [PRODUCT.tableLamp]),
    ).resolves.toEqual({ ...before, abandoned: before.abandoned + 1 });
  });

  it('leaves an order paid before its window ends alone when the job runs', async () => {
    const before = await reservations('sean@example.ie', [PRODUCT.laptop]);
    const order = await placeOrder({
      email: 'sean@example.ie',
      items: [{ productId: PRODUCT.laptop, quantity: 1 }],
    });
    // Payment is Phase 4; mark it paid as the payment would.
    await t.prisma.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'paid', status: 'confirmed', paidAt: new Date() },
    });

    await untilJobsDone(order.id, 1);

    await expect(orderStatus(order.id)).resolves.toEqual({
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    await expect(
      reservations('sean@example.ie', [PRODUCT.laptop]),
    ).resolves.toEqual({ ...before, stock: [before.stock[0] - 1] });
  });

  /** Queues a job through the app's QueueService; the worker picks it up. */
  const send: QueueService['send'] = (...args) =>
    t.app.get(ClsService).run(() => t.app.get(QueueService).send(...args));

  async function sendExpire(orderId: string) {
    await send(Queues.orderExpire, { orderId });
  }

  async function sendSweep() {
    await send(Queues.orderExpireSweep, {});
  }
});
