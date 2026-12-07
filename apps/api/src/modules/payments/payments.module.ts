import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { RefundProvider, SimulatedRefundProvider } from './refund.provider.js';

@Module({
  imports: [OrdersModule, CustomersModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    { provide: RefundProvider, useClass: SimulatedRefundProvider },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
