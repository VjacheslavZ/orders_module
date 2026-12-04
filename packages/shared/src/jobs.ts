/**
 * Background job contracts (pg-boss queue names and payloads).
 * Producers and consumers import from here, so modules never import each
 * other just to hand off work.
 */
export const Queues = {
  /** Delayed by the payment window; expires the order if still unpaid. */
  orderExpire: 'order.expire',
  /** Cron safety net: expires any overdue unpaid orders. */
  orderExpireSweep: 'order.expire-sweep',
  /** Simulated refund with the payment provider. */
  refundProcess: 'refund.process',
  /** Order confirmation email after a successful payment. */
  notifyOrderConfirmed: 'notification.order-confirmed',
  /** Refund confirmation email. */
  notifyRefundCompleted: 'notification.refund-completed',
} as const;
export type QueueName = (typeof Queues)[keyof typeof Queues];

export interface OrderJobPayload {
  orderId: string;
}

export interface JobPayloads {
  [Queues.orderExpire]: OrderJobPayload;
  [Queues.orderExpireSweep]: Record<string, never>;
  [Queues.refundProcess]: OrderJobPayload;
  [Queues.notifyOrderConfirmed]: OrderJobPayload;
  [Queues.notifyRefundCompleted]: OrderJobPayload;
}
