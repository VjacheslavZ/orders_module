import {
  formatMoney,
  Queues,
  type CreateOrderInput,
  type OrderDetailDto,
} from '@orders/shared';
import { ClsService } from 'nestjs-cls';
import request from 'supertest';
import { QueueService } from '../src/infrastructure/queue/queue.service.js';
import { insertOrder } from './support/fixtures.js';
import { startMailpit, type Mailpit } from './support/mailpit.js';
import { PRODUCT } from './support/seed-ids.js';
import type { TestApp } from './support/test-app.js';
import type { TestWorker } from './support/test-worker.js';

/**
 * Emails end to end: the API takes the payment, the real worker sends the email
 * over SMTP to a Mailpit container of this file's own.
 */
describe('notification emails', () => {
  let mailpit: Mailpit;
  let t: TestApp;
  let worker: TestWorker;

  beforeAll(async () => {
    mailpit = await startMailpit();
    // Set before the app is imported: the configuration is read when its modules load.
    process.env.SMTP_HOST = mailpit.smtpHost;
    process.env.SMTP_PORT = String(mailpit.smtpPort);
    const { createTestApp } = await import('./support/test-app.js');
    const { startTestWorker } = await import('./support/test-worker.js');
    t = await createTestApp();
    worker = await startTestWorker();
  }, 120_000);

  afterAll(async () => {
    await worker?.close();
    await t?.close();
    await mailpit?.stop();
  });

  const placeAndPay = async (body: CreateOrderInput) => {
    const order = (
      await request(t.http).post('/api/orders').send(body).expect(201)
    ).body as OrderDetailDto;
    await request(t.http)
      .post(`/api/orders/${order.id}/payments`)
      .send({ outcome: 'success' })
      .expect(200);
    return order;
  };

  /** An order already paid (or refunded), inserted without queueing any email. */
  const settledOrder = async (refunded = false) => {
    const { id } = await insertOrder(t.prisma, {
      customerEmail: 'bob@example.com',
      status: refunded ? 'refunded' : 'confirmed',
      paymentStatus: refunded ? 'refunded' : 'paid',
      paidAt: new Date(),
    });
    return (await request(t.http).get(`/api/orders/${id}`).expect(200))
      .body as OrderDetailDto;
  };

  const sendJob = (
    queue:
      typeof Queues.notifyOrderConfirmed | typeof Queues.notifyRefundCompleted,
    orderId: string,
  ) =>
    t.app
      .get(ClsService)
      .run(() => t.app.get(QueueService).send(queue, { orderId }));

  const notification = (
    orderId: string,
    type: 'order_confirmed' | 'refund_completed',
  ) =>
    t.prisma.notification.findUnique({
      where: { orderId_type: { orderId, type } },
      select: {
        status: true,
        attempts: true,
        recipient: true,
        lastError: true,
        sentAt: true,
      },
    });

  /** Waits until all of the order's jobs on `queue` have completed, and returns how many. */
  const untilJobsCompleted = async (
    queue: string,
    orderId: string,
    count: number,
  ) =>
    vi.waitFor(
      async () => {
        const jobs = await t.prisma.$queryRaw<{ state: string }[]>`
          SELECT state::text FROM pgboss.job
          WHERE name = ${queue} AND data->>'orderId' = ${orderId}`;
        expect(jobs.map((j) => j.state)).toEqual(
          Array(count).fill('completed'),
        );
      },
      { timeout: 15_000, interval: 200 },
    );

  it('emails the confirmation to the customer once the order is paid', async () => {
    const order = await placeAndPay({
      email: 'alice@example.com',
      items: [
        { productId: PRODUCT.oakDesk, quantity: 1 },
        { productId: PRODUCT.coffeeMug, quantity: 2 },
      ],
      couponCode: 'FURNITURE20',
    });

    await untilJobsCompleted(Queues.notifyOrderConfirmed, order.id, 1);

    await expect(notification(order.id, 'order_confirmed')).resolves.toEqual({
      status: 'sent',
      attempts: 1,
      recipient: 'alice@example.com',
      lastError: null,
      sentAt: expect.any(Date),
    });
    const emails = await mailpit.emailsAbout(order.number);
    expect(emails).toHaveLength(1);
    const [email] = emails;
    expect(email.to).toEqual(['alice@example.com']);
    expect(email.subject).toBe(`Order ${order.number} confirmed`);
    for (const line of order.lines) {
      expect(email.text).toContain(`${line.productName} × ${line.quantity}`);
    }
    expect(email.text).toMatch(/Discount \(FURNITURE20\)\s+−£50\.00/);
    expect(email.text).toMatch(
      new RegExp(`Total paid\\s+${formatMoney(order.total, 'GBP')}`),
    );
    expect(email.html).toContain(formatMoney(order.total, 'GBP'));
  });

  it('sends one email when the job runs again after the email was sent', async () => {
    const order = await placeAndPay({
      email: 'bob@example.com',
      items: [{ productId: PRODUCT.headphones, quantity: 1 }],
    });
    await untilJobsCompleted(Queues.notifyOrderConfirmed, order.id, 1);

    await sendJob(Queues.notifyOrderConfirmed, order.id);
    await untilJobsCompleted(Queues.notifyOrderConfirmed, order.id, 2);

    await expect(mailpit.emailsAbout(order.number)).resolves.toHaveLength(1);
    await expect(
      notification(order.id, 'order_confirmed'),
    ).resolves.toMatchObject({
      status: 'sent',
      attempts: 1,
    });
  });

  it('emails the refund once, separately from the confirmation', async () => {
    const order = await settledOrder(true);

    await sendJob(Queues.notifyOrderConfirmed, order.id);
    await sendJob(Queues.notifyRefundCompleted, order.id);
    await sendJob(Queues.notifyRefundCompleted, order.id);
    await untilJobsCompleted(Queues.notifyRefundCompleted, order.id, 2);
    await untilJobsCompleted(Queues.notifyOrderConfirmed, order.id, 1);

    const emails = await mailpit.emailsAbout(order.number);
    expect(emails.map((e) => e.subject).sort()).toEqual([
      `Order ${order.number} confirmed`,
      `Refund for order ${order.number} completed`,
    ]);
    const refund = emails.find((e) => e.subject.startsWith('Refund'))!;
    expect(refund.to).toEqual(['bob@example.com']);
    expect(refund.text).toContain(
      `We have refunded ${formatMoney(order.total, 'GBP')} for order ${order.number}`,
    );
    expect(refund.text).toMatch(/Total refunded\s+£/);
    await expect(
      notification(order.id, 'refund_completed'),
    ).resolves.toMatchObject({
      status: 'sent',
      attempts: 1,
    });
  });
});
