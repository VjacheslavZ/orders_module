import { Queues, type QueueName } from '@orders/shared';
import type { Queue } from 'pg-boss';

type QueueDefinition = Omit<Queue, 'name'>;

const deadLetter = (name: string) => `${name}.dlq`;

/** Retry policy per queue. Dead-letter queues are created before their parents. */
export const QUEUE_DEFINITIONS: Record<QueueName, QueueDefinition> = {
  [Queues.orderExpire]: {
    retryLimit: 5,
    retryDelay: 5,
    retryBackoff: true,
  },
  [Queues.orderExpireSweep]: {
    retryLimit: 0,
  },
  [Queues.refundProcess]: {
    retryLimit: 5,
    retryDelay: 10,
    retryBackoff: true,
    deadLetter: deadLetter(Queues.refundProcess),
  },
  [Queues.notifyOrderConfirmed]: {
    retryLimit: 8,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 600,
    deadLetter: deadLetter(Queues.notifyOrderConfirmed),
  },
  [Queues.notifyRefundCompleted]: {
    retryLimit: 8,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 600,
    deadLetter: deadLetter(Queues.notifyRefundCompleted),
  },
};

/** Cron schedules, registered by the worker process only. */
export const SCHEDULES: Array<{ queue: QueueName; cron: string }> = [
  { queue: Queues.orderExpireSweep, cron: '* * * * *' },
];
