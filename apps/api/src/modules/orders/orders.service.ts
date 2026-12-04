import { Inject, Injectable, NotImplementedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderNotFoundError } from './orders.errors.js';
import { TransactionHost, Transactional } from '@nestjs-cls/transactional';
import type {
  CreateOrderInput,
  ListOrdersQuery,
  OrderDetailDto,
  OrderSummaryDto,
  Page,
  QuoteDto,
} from '@orders/shared';
import type { Env } from '../../config/env.js';
import type {
  OrderStatus,
  PaymentStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CustomersService } from '../customers/customers.service.js';
import {
  orderDetailInclude,
  toOrderDetail,
  toOrderSummary,
} from './orders.mapper.js';

@Injectable()
export class OrdersService {
  constructor(
    @Inject(TransactionHost) private readonly txHost: TxHost,
    private readonly catalog: CatalogService,
    private readonly customers: CustomersService,
    private readonly queue: QueueService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ---------------------------------------------------------------- reads

  async list(query: ListOrdersQuery): Promise<Page<OrderSummaryDto>> {
    const orders = await this.txHost.tx.order.findMany({
      where: query.email ? { customerEmail: query.email } : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
    });
    const hasMore = orders.length > query.limit;
    const page = hasMore ? orders.slice(0, query.limit) : orders;
    return {
      items: page.map(toOrderSummary),
      nextCursor: hasMore ? page[page.length - 1].id : null,
    };
  }

  async getDetail(id: string): Promise<OrderDetailDto> {
    const order = await this.txHost.tx.order.findUnique({
      where: { id },
      include: orderDetailInclude,
    });
    if (!order) throw new OrderNotFoundError(id);
    return toOrderDetail(order);
  }

  // ---------------------------------------------------------------- commands

  /**
   * Prices a basket for the customer without side effects (checkout preview).
   * TODO:
   *  1. customers.findByEmail -> 404 "customer not found"
   *  2. catalog.findMany(items) -> every product exists and has a price in customer.orderCurrency
   *  3. optional coupon: customers.findCoupon, not expired, not reserved/redeemed
   *  4. priceOrder({ lines, vatRateBps: VAT_RATE_BPS[customer.deliveryCountry], coupon })
   */
  async quote(_input: CreateOrderInput): Promise<QuoteDto> {
    throw new NotImplementedException('OrdersService.quote');
  }

  /**
   * Creates the order in ONE transaction (all or nothing):
   * TODO:
   *  1. same validation and pricing as quote()
   *  2. insert order + items (price snapshots), expiresAt = now + PAYMENT_WINDOW_SECONDS
   *  3. catalog.reserveStock per line -> 409 if false
   *  4. customers.reserveCoupon -> 409 if false
   *  5. queue.send(Queues.orderExpire, { orderId }, { startAfter: window, singletonKey: orderId })
   *  Idempotency: unique orders.idempotency_key; on conflict return the existing order.
   */
  @Transactional()
  async create(
    _input: CreateOrderInput,
    _idempotencyKey?: string,
  ): Promise<OrderDetailDto> {
    throw new NotImplementedException('OrdersService.create');
  }

  /**
   * Called by the order.expire job and the sweeper. Idempotent.
   * TODO:
   *  1. transition(orderId, ['pending', 'failed'] -> 'expired' / 'cancelled', expiresAt <= now)
   *  2. if it changed: release stock per item, customers.releaseCoupon, customers.incrementAbandoned
   */
  @Transactional()
  async expire(_orderId: string): Promise<boolean> {
    throw new NotImplementedException('OrdersService.expire');
  }

  /** Returns ids of unpaid orders past their deadline (sweeper safety net). */
  async findOverdueIds(limit = 100): Promise<string[]> {
    const rows = await this.txHost.tx.order.findMany({
      where: {
        paymentStatus: { in: ['pending', 'failed'] },
        expiresAt: { lte: new Date() },
      },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: limit,
    });
    return rows.map((r) => r.id);
  }

  // ------------------------------------------- status transitions (used by payments)

  /** Successful payment. Fails (false) if the order is not payable any more. */
  markPaid(orderId: string): Promise<boolean> {
    return this.transition(
      orderId,
      ['pending', 'failed'],
      { paymentStatus: 'paid', status: 'confirmed', paidAt: new Date() },
      { expiresAt: { gt: new Date() } },
    );
  }

  markPaymentFailed(orderId: string): Promise<boolean> {
    return this.transition(
      orderId,
      ['pending', 'failed'],
      { paymentStatus: 'failed' },
      { expiresAt: { gt: new Date() } },
    );
  }

  markRefundPending(orderId: string): Promise<boolean> {
    return this.transition(orderId, ['paid', 'refund_failed'], {
      paymentStatus: 'refund_pending',
    });
  }

  markRefunded(orderId: string): Promise<boolean> {
    return this.transition(orderId, ['refund_pending'], {
      paymentStatus: 'refunded',
      status: 'refunded',
      refundedAt: new Date(),
    });
  }

  markRefundFailed(orderId: string): Promise<boolean> {
    return this.transition(orderId, ['refund_pending'], {
      paymentStatus: 'refund_failed',
    });
  }

  /**
   * Compare-and-set on payment status. Concurrent requests and jobs race on
   * this single UPDATE; exactly one wins, the rest get `false` (-> HTTP 409).
   */
  private async transition(
    orderId: string,
    from: PaymentStatus[],
    data: {
      paymentStatus: PaymentStatus;
      status?: OrderStatus;
    } & Omit<Prisma.OrderUpdateManyMutationInput, 'paymentStatus' | 'status'>,
    extraWhere: Prisma.OrderWhereInput = {},
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.order.updateMany({
      where: { id: orderId, paymentStatus: { in: from }, ...extraWhere },
      data,
    });
    return count === 1;
  }
}
