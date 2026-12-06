import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  createOrderSchema,
  IDEMPOTENT_REPLAYED_HEADER,
  listOrdersQuerySchema,
  orderIdParamsSchema,
  type CreateOrderInput,
  type ListOrdersQuery,
} from '@orders/shared';
import { IdempotencyKey } from '../../common/idempotency/idempotency-key.decorator.js';
import { OrdersService } from './orders.service.js';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(@Query({ schema: listOrdersQuerySchema }) query: ListOrdersQuery) {
    return this.orders.list(query);
  }

  @Get(':id')
  get(@Param({ schema: orderIdParamsSchema }) params: { id: string }) {
    return this.orders.getDetail(params.id);
  }

  /** Checkout preview: products, discounts, VAT and total. No side effects. */
  @Post('quote')
  @HttpCode(200)
  quote(@Body({ schema: createOrderSchema }) input: CreateOrderInput) {
    return this.orders.quote(input);
  }

  /**
   * Places the order. Retrying with the same `Idempotency-Key` returns the same
   * order (marked with `Idempotent-Replayed: true`) instead of placing another.
   */
  @Post()
  async create(
    @Body({ schema: createOrderSchema }) input: CreateOrderInput,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Res({ passthrough: true })
    res: { setHeader(name: string, value: string): void },
  ) {
    const { order, replayed } = await this.orders.create(input, idempotencyKey);
    if (replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return order;
  }
}
