import { Module } from '@nestjs/common';
import { OrdersModule } from './orders.module.js';
import { OrdersProcessor } from './orders.processor.js';

/** Job consumers of the orders module; imported by the worker process only. */
@Module({
  imports: [OrdersModule],
  providers: [OrdersProcessor],
})
export class OrdersWorkerModule {}
