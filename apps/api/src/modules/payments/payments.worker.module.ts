import { Module } from '@nestjs/common';
import { PaymentsModule } from './payments.module.js';
import { PaymentsProcessor } from './payments.processor.js';

@Module({
  imports: [PaymentsModule],
  providers: [PaymentsProcessor],
})
export class PaymentsWorkerModule {}
