import { Inject, Injectable, NotImplementedException } from '@nestjs/common';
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
  OrderExpiredError,
  PaymentIdempotencyKeyReusedError,
} from './payments.errors.js';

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
  constructor(
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly orders: OrdersService,
    private readonly customers: CustomersService,
    private readonly queue: QueueService,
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
   * One transaction:
   * TODO:
   *  1. orders.markRefundPending -> 409 unless paid (or refund_failed, to retry)
   *  2. upsert refund row (orderId unique, amount = order.total)
   *  3. queue.send(Queues.refundProcess, { orderId }, { singletonKey: orderId })
   */
  @Transactional()
  async requestRefund(_orderId: string): Promise<OrderDetailDto> {
    throw new NotImplementedException('PaymentsService.requestRefund');
  }

  /**
   * refund.process job (at-least-once, must be idempotent):
   * TODO:
   *  1. skip if refund already succeeded
   *  2. call simulated provider (REFUND_FAILURE_RATE) OUTSIDE any transaction
   *  3. in a transaction: refund succeeded + orders.markRefunded
   *     + queue.send(Queues.notifyRefundCompleted, { orderId })
   *  4. on provider error: rethrow so pg-boss retries; after the last retry
   *     mark refund failed + orders.markRefundFailed (customer can request again)
   */
  async processRefund(_orderId: string): Promise<void> {
    throw new NotImplementedException('PaymentsService.processRefund');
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
