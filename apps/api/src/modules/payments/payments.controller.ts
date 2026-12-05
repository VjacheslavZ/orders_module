import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import {
  IDEMPOTENCY_KEY_HEADER,
  orderRouteParamsSchema,
  payOrderSchema,
  type PayOrderInput,
} from '@orders/shared';

type OrderRouteParams = { orderId: string };
import { PaymentsService } from './payments.service.js';

@Controller('orders/:orderId')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Simulated payment attempt: { outcome: 'success' | 'failure' }. */
  @Post('payments')
  @HttpCode(200)
  pay(
    @Param({ schema: orderRouteParamsSchema }) params: OrderRouteParams,
    @Body({ schema: payOrderSchema }) input: PayOrderInput,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyKey?: string,
  ) {
    return this.payments.pay(params.orderId, input, idempotencyKey);
  }

  /** Full refund of a paid order; processed asynchronously. */
  @Post('refund')
  @HttpCode(202)
  refund(@Param({ schema: orderRouteParamsSchema }) params: OrderRouteParams) {
    return this.payments.requestRefund(params.orderId);
  }
}
