import {
  Inject,
  Injectable,
  Logger,
  NotImplementedException,
} from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { NotificationType } from '../../generated/prisma/client.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { OrdersService } from '../orders/orders.service.js';
import { EmailSender } from './email/email.sender.js';
import {
  orderConfirmationEmail,
  type EmailContent,
  type EmailOrder,
} from './email/templates.js';

/** Longest error message kept in `notifications.last_error`. */
const MAX_ERROR_LENGTH = 1_000;

/**
 * Sends customer emails from queue jobs. Never called synchronously by orders
 * or payments, so an email outage cannot block or roll back a payment.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly orders: OrdersService,
    private readonly email: EmailSender,
  ) {}

  /** notification.order-confirmed job: emails the customer once the order is paid. */
  async sendOrderConfirmation(orderId: string): Promise<void> {
    await this.deliver(orderId, 'order_confirmed', orderConfirmationEmail);
  }

  /** notification.refund-completed job; same pattern as sendOrderConfirmation. */
  async sendRefundCompleted(_orderId: string): Promise<void> {
    throw new NotImplementedException(
      'NotificationsService.sendRefundCompleted',
    );
  }

  /**
   * Sends one email of `type` for the order, at most once once it has succeeded.
   * Jobs are at-least-once, so:
   *  1. claim the order's `notifications` row (unique on order id + type), and
   *     skip if the email was already sent;
   *  2. send the email outside any transaction;
   *  3. mark the row sent. On failure, record the error and rethrow so pg-boss
   *     retries the job; the row stays `pending` until the dead-letter handler.
   *
   * A crash between 2 and 3 sends the email again on the retry: no email
   * provider can take part in our transaction, so delivery is at-least-once.
   */
  private async deliver(
    orderId: string,
    type: NotificationType,
    render: (order: EmailOrder) => EmailContent,
  ): Promise<void> {
    const order = await this.orders.getDetail(orderId);
    if (!(await this.claim(orderId, type, order.customerEmail))) {
      this.logger.log(
        `${type} email for ${order.number} already sent, skipping`,
      );
      return;
    }

    const where = { orderId_type: { orderId, type } };
    try {
      await this.email.send({ to: order.customerEmail, ...render(order) });
    } catch (error) {
      await this.txHost.tx.notification.update({
        where,
        data: { lastError: errorMessage(error) },
      });
      throw error;
    }

    await this.txHost.tx.notification.update({
      where,
      data: { status: 'sent', sentAt: new Date(), lastError: null },
    });
  }

  /**
   * Counts this attempt on the notification row, creating it on the first one.
   * Returns false, writing nothing, when the email was already sent.
   */
  private async claim(
    orderId: string,
    type: NotificationType,
    recipient: string,
  ): Promise<boolean> {
    const db = this.txHost.tx;
    const { count } = await db.notification.updateMany({
      where: { orderId, type, status: { not: 'sent' } },
      data: { attempts: { increment: 1 }, recipient },
    });
    if (count > 0) return true;

    // No row yet, or already sent. A conflict means the row exists, so it was
    // sent (or a concurrent delivery has just created it): either way, skip.
    const created = await db.notification.createMany({
      data: { orderId, type, recipient, attempts: 1 },
      skipDuplicates: true,
    });
    return created.count > 0;
  }
}

const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(
    0,
    MAX_ERROR_LENGTH,
  );
