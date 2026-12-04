import { Module } from '@nestjs/common';
import { CoreModule } from './infrastructure/core.module.js';
import { NotificationsWorkerModule } from './modules/notifications/notifications.worker.module.js';
import { OrdersWorkerModule } from './modules/orders/orders.worker.module.js';
import { PaymentsWorkerModule } from './modules/payments/payments.worker.module.js';

/** Worker process: no HTTP; consumes pg-boss queues and runs cron schedules. */
@Module({
  imports: [
    CoreModule.forRoot('worker'),
    OrdersWorkerModule,
    PaymentsWorkerModule,
    NotificationsWorkerModule,
  ],
})
export class WorkerModule {}
