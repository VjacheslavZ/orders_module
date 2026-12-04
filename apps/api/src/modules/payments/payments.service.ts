import { Inject, Injectable, NotImplementedException } from '@nestjs/common';
import { TransactionHost, Transactional } from '@nestjs-cls/transactional';
import type { OrderDetailDto, PayOrderInput } from '@orders/shared';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { CustomersService } from '../customers/customers.service.js';
import { OrdersService } from '../orders/orders.service.js';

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
   * One transaction:
   * TODO:
   *  1. insert payment_attempt (outcome, idempotency key -> replay returns the same result)
   *  2. failure: orders.markPaymentFailed -> 409 if the order is not payable
   *  3. success: orders.markPaid -> 409 if expired / already paid (lost the race)
   *     customers.incrementCompleted, customers.redeemCoupon
   *     queue.send(Queues.notifyOrderConfirmed, { orderId })   // committed with the payment
   *  Email is never sent here: payment completes without waiting for it.
   */
  @Transactional()
  async pay(
    _orderId: string,
    _input: PayOrderInput,
    _idempotencyKey?: string,
  ): Promise<OrderDetailDto> {
    throw new NotImplementedException('PaymentsService.pay');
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
}
