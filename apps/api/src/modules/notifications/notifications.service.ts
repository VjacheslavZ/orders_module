import { Inject, Injectable, Logger } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { NotificationType } from '../../generated/prisma/client.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { OrdersService } from '../orders/orders.service.js';
import { EmailSender } from './email/email.sender.js';
import {
  orderConfirmationEmail,
  refundCompletedEmail,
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

  /** notification.refund-completed job: emails the customer once the refund has gone through. */
  async sendRefundCompleted(orderId: string): Promise<void> {
    await this.deliver(orderId, 'refund_completed', refundCompletedEmail);
  }

  /**
   * Dead-letter handler: every retry of the email failed. Marks the notification
   * failed and logs an alert, once: a repeated job, or an email that was sent
   * after all, changes nothing.
   */
  async markFailed(orderId: string, type: NotificationType): Promise<void> {
    const db = this.txHost.tx;
    const where = { orderId_type: { orderId, type } };
    const order = await this.orders.getDetail(orderId);

    const { count } = await db.notification.updateMany({
      where: { orderId, type, status: 'pending' },
      data: { status: 'failed' },
    });
    if (count === 0) {
      // No row means no attempt got as far as claiming one.
      const created = await db.notification.createMany({
        data: {
          orderId,
          type,
          recipient: order.customerEmail,
          status: 'failed',
        },
        skipDuplicates: true,
      });
      if (created.count === 0) {
        const { status } = await db.notification.findUniqueOrThrow({ where });
        this.logger.log(
          `${type} email for ${order.number} is already ${status}, not marking it failed`,
        );
        return;
      }
    }

    const failed = await db.notification.findUniqueOrThrow({ where });
    this.logger.error(
      `ALERT: ${type} email for ${order.number} to ${failed.recipient} failed for good ` +
        `after ${failed.attempts} attempt${failed.attempts === 1 ? '' : 's'}: ${failed.lastError ?? 'no attempt recorded'}`,
    );
  }

  /**
   * Sends the order's email of `type`; once it has gone out, never again.
   * Jobs are at-least-once, so:
   *  1. claim the order's `notifications` row (unique on order id + type), and
   *     skip if the email was already sent;
   *  2. send the email outside any transaction;
   *  3. mark the row sent. On failure, record the error and rethrow so pg-boss
   *     retries the job; the row stays `pending` until `markFailed`.
   *
   * A crash between 2 and 3 sends the email again on the retry: no email
   * provider can take part in our transaction, so delivery is at-least-once.
   * The claim stops repeats after a send, not two jobs for the same email
   * running at the same moment: producers queue one job per email (the payment
   * is recorded once), and pg-boss runs a job again only after it has stopped.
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
      // Back to pending in case a failed email is being tried again.
      data: { attempts: { increment: 1 }, recipient, status: 'pending' },
    });
    if (count > 0) return true;

    // No row yet, or already sent: a conflict means the row exists, and the
    // update above did not match it, so it was sent. Skip.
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
