import { Body, Controller, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  IDEMPOTENT_REPLAYED_HEADER,
  orderRouteParamsSchema,
  payOrderSchema,
  type PayOrderInput,
} from '@orders/shared';
import { IdempotencyKey } from '../../common/idempotency/idempotency-key.decorator.js';
import { PaymentsService } from './payments.service.js';

type OrderRouteParams = { orderId: string };

@Controller('orders/:orderId')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * Simulated payment attempt: { outcome: 'success' | 'failure' }. Retrying with
   * the same `Idempotency-Key` returns the order without paying again (marked
   * `Idempotent-Replayed: true`).
   */
  @Post('payments')
  @HttpCode(200)
  async pay(
    @Param({ schema: orderRouteParamsSchema }) params: OrderRouteParams,
    @Body({ schema: payOrderSchema }) input: PayOrderInput,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Res({ passthrough: true })
    res: { setHeader(name: string, value: string): void },
  ) {
    const { order, replayed } = await this.payments.pay(
      params.orderId,
      input,
      idempotencyKey,
    );
    if (replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return order;
  }

  /** Full refund of a paid order; processed asynchronously. */
  @Post('refund')
  @HttpCode(202)
  refund(@Param({ schema: orderRouteParamsSchema }) params: OrderRouteParams) {
    return this.payments.requestRefund(params.orderId);
  }
}
