import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { Queues } from '@orders/shared';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { NotificationsService } from './notifications.service.js';

@Injectable()
export class NotificationsProcessor implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(
      Queues.notifyOrderConfirmed,
      (job) => this.notifications.sendOrderConfirmation(job.data.orderId),
      { localConcurrency: 5 },
    );
    await this.queue.work(Queues.notifyRefundCompleted, (job) =>
      this.notifications.sendRefundCompleted(job.data.orderId),
    );
    // Retries exhausted: give up on the email and raise an alert.
    await this.queue.workDeadLetter(Queues.notifyOrderConfirmed, (job) =>
      this.notifications.markFailed(job.data.orderId, 'order_confirmed'),
    );
    await this.queue.workDeadLetter(Queues.notifyRefundCompleted, (job) =>
      this.notifications.markFailed(job.data.orderId, 'refund_completed'),
    );
  }
}
