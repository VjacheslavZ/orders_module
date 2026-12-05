import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  createOrderSchema,
  IDEMPOTENCY_KEY_HEADER,
  listOrdersQuerySchema,
  orderIdParamsSchema,
  type CreateOrderInput,
  type ListOrdersQuery,
} from '@orders/shared';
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

  @Post()
  create(
    @Body({ schema: createOrderSchema }) input: CreateOrderInput,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyKey?: string,
  ) {
    return this.orders.create(input, idempotencyKey);
  }
}
