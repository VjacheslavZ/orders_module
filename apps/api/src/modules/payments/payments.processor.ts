import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { Queues } from '@orders/shared';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { PaymentsService } from './payments.service.js';

@Injectable()
export class PaymentsProcessor implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly payments: PaymentsService,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(Queues.refundProcess, (job) =>
      this.payments.processRefund(job.data.orderId),
    );
    // Retries exhausted: give up so the customer can ask for the refund again.
    await this.queue.workDeadLetter(Queues.refundProcess, (job) =>
      this.payments.failRefund(job.data.orderId),
    );
  }
}
