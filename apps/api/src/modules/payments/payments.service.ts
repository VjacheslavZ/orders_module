import { Inject, Injectable, Logger } from '@nestjs/common';
import { TransactionHost, Transactional } from '@nestjs-cls/transactional';
import {
  Queues,
  type OrderDetailDto,
  type PayOrderInput,
} from '@orders/shared';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { CustomersService } from '../customers/customers.service.js';
import { OrderNotFoundError } from '../orders/orders.errors.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  OrderAlreadyPaidError,
  OrderAlreadyRefundedError,
  OrderExpiredError,
  OrderNotPaidError,
  PaymentIdempotencyKeyReusedError,
} from './payments.errors.js';
import { RefundProvider } from './refund.provider.js';

/** First half of the two-int advisory lock keys taken on payment idempotency keys. */
const PAYMENT_KEY_LOCK_SPACE = 1002;

/** Shown for a simulated decline. */
const DECLINED = 'Declined by the payment provider (simulated)';

/**
 * Simulated payment provider. Owns payment attempts and refunds; changes order
 * status only through OrdersService (dependency is one-way: payments -> orders).
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly orders: OrdersService,
    private readonly customers: CustomersService,
    private readonly queue: QueueService,
    private readonly refundProvider: RefundProvider,
  ) {}

  /**
   * One payment attempt with the simulated outcome, in one transaction:
   * - success: the order becomes paid (only while unpaid and before `expiresAt`),
   *   its coupon is redeemed, the customer's completed count increases and the
   *   confirmation email is queued; the email is never sent here, so payment
   *   does not wait for it;
   * - failure: the payment is marked failed; the customer may retry until the
   *   order expires.
   * The attempt is recorded either way. An order that cannot be paid any more
   * is a 409 and nothing is written.
   *
   * With an idempotency key, a repeat of the same attempt returns the order as it
   * is now (`replayed`) without paying again; the key with a different attempt
   * is a 422.
   */
  @Transactional()
  async pay(
    orderId: string,
    input: PayOrderInput,
    idempotencyKey?: string,
  ): Promise<{ order: OrderDetailDto; replayed: boolean }> {
    if (idempotencyKey) {
      const earlier = await this.findAttemptByKey(idempotencyKey);
      if (earlier) {
        if (earlier.orderId !== orderId || earlier.outcome !== input.outcome) {
          throw new PaymentIdempotencyKeyReusedError();
        }
        return { order: await this.orders.getDetail(orderId), replayed: true };
      }
    }

    const order = await this.orders.findPaymentState(orderId);
    if (!order) throw new OrderNotFoundError(orderId);

    const succeeded = input.outcome === 'success';
    // Compare-and-set: only one of a payment and the expiry job can win.
    const changed = succeeded
      ? await this.orders.markPaid(orderId)
      : await this.orders.markPaymentFailed(orderId);
    if (!changed) throw await this.notPayable(orderId);

    await this.txHost.tx.paymentAttempt.create({
      data: {
        orderId,
        outcome: input.outcome,
        failureReason: succeeded ? null : DECLINED,
        idempotencyKey,
      },
    });
    if (succeeded) {
      await this.customers.redeemCoupon(orderId);
      await this.customers.incrementCompleted(order.customerId);
      // Committed with the payment: the email is sent if and only if it is paid.
      await this.queue.send(Queues.notifyOrderConfirmed, { orderId });
    }

    return { order: await this.orders.getDetail(orderId), replayed: false };
  }

  /**
   * Full refund of a paid order (or a new try after a refund failed), in one
   * transaction: the order becomes `refund_pending`, its refund row is created
   * (or reset) for the order total, and `refund.process` is queued to call the
   * provider. The response does not wait for the provider (202).
   *
   * Asking again while the refund is pending changes nothing and returns the
   * order, so a double click or two requests at once queue one refund. An order
   * that was never paid, or is already refunded, is a 409.
   */
  @Transactional()
  async requestRefund(orderId: string): Promise<OrderDetailDto> {
    const order = await this.orders.findPaymentState(orderId);
    if (!order) throw new OrderNotFoundError(orderId);

    // Compare-and-set: of several requests at once, exactly one moves the order.
    if (!(await this.orders.markRefundPending(orderId))) {
      const now = await this.orders.findPaymentState(orderId);
      if (now?.paymentStatus === 'refund_pending') {
        return this.orders.getDetail(orderId);
      }
      throw now?.paymentStatus === 'refunded'
        ? new OrderAlreadyRefundedError(orderId)
        : new OrderNotPaidError(orderId);
    }

    await this.txHost.tx.refund.upsert({
      where: { orderId },
      create: { orderId, amount: order.total },
      update: { status: 'pending', failureReason: null, completedAt: null },
    });
    // Committed with the request: the refund is processed if and only if it was accepted.
    await this.queue.send(Queues.refundProcess, { orderId });

    return this.orders.getDetail(orderId);
  }

  /**
   * refund.process job (at-least-once):
   *  1. skip unless the order is still `refund_pending` (a repeated job, or a
   *     refund that already went through);
   *  2. count the attempt and call the provider outside any transaction, keyed by
   *     the refund id so a retry or a repeated job cannot refund twice;
   *  3. in one transaction: mark the order refunded (compare-and-set), the refund
   *     succeeded, and queue the refund email.
   * A provider error is recorded on the refund and rethrown, so pg-boss retries;
   * the order stays `refund_pending` until the dead-letter handler gives up.
   */
  async processRefund(orderId: string): Promise<void> {
    const db = this.txHost.tx;
    const refund = await db.refund.findUnique({
      where: { orderId },
      include: { order: { select: { paymentStatus: true, currency: true } } },
    });
    if (refund?.order.paymentStatus !== 'refund_pending') {
      this.logger.log(
        `Refund of order ${orderId} is not pending (${refund?.order.paymentStatus ?? 'no refund'}), skipping`,
      );
      return;
    }

    await db.refund.update({
      where: { id: refund.id },
      data: { attempts: { increment: 1 } },
    });
    let reference: string;
    try {
      ({ reference } = await this.refundProvider.refund({
        idempotencyKey: refund.id,
        amount: refund.amount,
        currency: refund.order.currency,
      }));
    } catch (error) {
      await db.refund.update({
        where: { id: refund.id },
        data: {
          failureReason: (error instanceof Error
            ? error.message
            : String(error)
          ).slice(0, 1_000),
        },
      });
      throw error;
    }

    await this.completeRefund(orderId, refund.id, reference);
  }

  /**
   * Dead-letter handler for refund.process: every retry failed. The order becomes
   * `refund_failed`, so the customer can request the refund again, the refund is
   * marked failed, and an alert is logged. Once: if the order is no longer
   * `refund_pending` (a repeated job, or the refund went through), nothing changes.
   */
  async failRefund(orderId: string): Promise<void> {
    const failed = await this.markRefundFailed(orderId);
    if (!failed) {
      this.logger.log(
        `Refund of order ${orderId} is not pending, not marking it failed`,
      );
      return;
    }
    const { number } = await this.orders.getDetail(orderId);
    this.logger.error(
      `ALERT: refund of ${number} failed for good after ${failed.attempts} ` +
        `attempt${failed.attempts === 1 ? '' : 's'}: ${failed.failureReason ?? 'no attempt recorded'}. ` +
        'The customer can request it again.',
    );
  }

  @Transactional()
  private async markRefundFailed(orderId: string) {
    if (!(await this.orders.markRefundFailed(orderId))) return null;
    return this.txHost.tx.refund.update({
      where: { orderId },
      data: { status: 'failed' },
      select: { attempts: true, failureReason: true },
    });
  }

  /** The provider has refunded: record it, once, and email the customer. */
  @Transactional()
  private async completeRefund(
    orderId: string,
    refundId: string,
    providerReference: string,
  ): Promise<void> {
    // Compare-and-set: of two jobs that both got here, one records the refund.
    if (!(await this.orders.markRefunded(orderId))) return;
    await this.txHost.tx.refund.update({
      where: { id: refundId },
      data: {
        status: 'succeeded',
        providerReference,
        completedAt: new Date(),
        failureReason: null,
      },
    });
    // Committed with the refund: the email is sent if and only if it is recorded.
    await this.queue.send(Queues.notifyRefundCompleted, { orderId });
  }

  /**
   * The attempt made with this idempotency key, if any. Locks the key until the
   * transaction ends, so a concurrent repeat waits and then replays this one.
   */
  private async findAttemptByKey(key: string) {
    await this.txHost.tx
      .$executeRaw`SELECT pg_advisory_xact_lock(${PAYMENT_KEY_LOCK_SPACE}::int, hashtext(${key}))`;
    return this.txHost.tx.paymentAttempt.findUnique({
      where: { idempotencyKey: key },
      select: { orderId: true, outcome: true },
    });
  }

  /** Why the order could not be paid, read after the compare-and-set missed. */
  private async notPayable(orderId: string) {
    const order = await this.orders.findPaymentState(orderId);
    const unpaid =
      order?.paymentStatus === 'pending' || order?.paymentStatus === 'failed';
    return unpaid || order?.paymentStatus === 'expired'
      ? new OrderExpiredError(orderId)
      : new OrderAlreadyPaidError(orderId);
  }
}
