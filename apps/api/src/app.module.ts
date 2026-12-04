import { Module } from '@nestjs/common';
import { HealthController } from './infrastructure/health/health.controller.js';
import { CoreModule } from './infrastructure/core.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';

/** HTTP API process: handles requests and only *sends* background jobs. */
@Module({
  imports: [
    CoreModule.forRoot('api'),
    CatalogModule,
    CustomersModule,
    OrdersModule,
    PaymentsModule,
    NotificationsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
