import { Inject, Injectable, NotImplementedException } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { OrdersService } from '../orders/orders.service.js';
import { EmailSender } from './email/email.sender.js';

/**
 * Sends customer emails from queue jobs. Never called synchronously by orders
 * or payments, so an email outage cannot block or roll back a payment.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly orders: OrdersService,
    private readonly email: EmailSender,
  ) {}

  /**
   * notification.order-confirmed job (at-least-once):
   * TODO:
   *  1. upsert notifications row (orderId + type unique); if status = sent -> return (dedupe)
   *  2. load order detail (orders.getDetail) and render the confirmation email
   *  3. email.send(...) outside any transaction
   *  4. success -> status sent, sentAt; error -> attempts++, lastError, rethrow so pg-boss retries
   *  After the last retry the job moves to the dead-letter queue and the row stays `failed`.
   */
  async sendOrderConfirmation(_orderId: string): Promise<void> {
    throw new NotImplementedException('NotificationsService.sendOrderConfirmation');
  }

  /** notification.refund-completed job; same pattern as sendOrderConfirmation. */
  async sendRefundCompleted(_orderId: string): Promise<void> {
    throw new NotImplementedException('NotificationsService.sendRefundCompleted');
  }
}
