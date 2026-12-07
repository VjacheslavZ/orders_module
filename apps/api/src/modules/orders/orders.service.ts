import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TransactionHost, Transactional } from '@nestjs-cls/transactional';
import {
  Queues,
  VAT_RATE_BPS,
  type CreateOrderInput,
  type ListOrdersQuery,
  type OrderDetailDto,
  type OrderSummaryDto,
  type Page,
  type QuoteDto,
} from '@orders/shared';
import type { Env } from '../../config/env.js';
import type {
  Customer,
  CustomerCoupon,
  OrderStatus,
  PaymentStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';
import { CatalogService, priceIn } from '../catalog/catalog.service.js';
import { CustomersService } from '../customers/customers.service.js';
import {
  CouponAlreadyUsedError,
  CouponExpiredError,
  CouponInUseError,
  CouponNotFoundError,
  CustomerNotFoundError,
  IdempotencyKeyReusedError,
  OrderNotFoundError,
  OutOfStockError,
  ProductNotFoundError,
  ProductNotSoldInCurrencyError,
  type LineProblem,
} from './orders.errors.js';
import {
  orderDetailInclude,
  toOrderDetail,
  toOrderItem,
  toOrderSummary,
  toQuote,
} from './orders.mapper.js';
import {
  priceOrder,
  type PricingLineInput,
  type PricingResult,
} from './pricing/pricing.js';

/** First half of the two-int advisory lock keys taken on idempotency keys. */
const IDEMPOTENCY_LOCK_SPACE = 1001;

/**
 * Whether a create request asks for the order that `order` records: same
 * customer, same products and quantities, same coupon. Compared on what the
 * order stores, so no copy of the original request is needed.
 */
function isSameOrderRequest(
  order: {
    customerEmail: string;
    couponCode: string | null;
    items: { productId: string; quantity: number }[];
  },
  input: CreateOrderInput,
): boolean {
  const quantities = new Map(order.items.map((i) => [i.productId, i.quantity]));
  return (
    order.customerEmail === input.email &&
    (order.couponCode ?? null) === (input.couponCode?.toUpperCase() ?? null) &&
    input.items.length === quantities.size &&
    input.items.every((i) => quantities.get(i.productId) === i.quantity)
  );
}

/** A basket checked against the catalogue and the customer's coupon, and priced. */
export interface PricedBasket {
  customer: Customer;
  coupon: CustomerCoupon | null;
  vatRateBps: number;
  pricing: PricingResult;
}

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

  /** Checkout preview: prices the basket for the customer. No side effects. */
  async quote(input: CreateOrderInput): Promise<QuoteDto> {
    return toQuote(await this.priceBasket(input));
  }

  /**
   * Places the order in one transaction: the same checks and pricing as quote(),
   * then stock and coupon reservations, the order with its price snapshots, and
   * the delayed `order.expire` job. Any failure rolls all of it back, the job
   * included.
   *
   * With an idempotency key, a repeat of the same request returns the order the
   * first one created (`replayed`), in its current state; the same key with a
   * different request is a 422.
   */
  @Transactional()
  async create(
    input: CreateOrderInput,
    idempotencyKey?: string,
  ): Promise<{ order: OrderDetailDto; replayed: boolean }> {
    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(idempotencyKey);
      if (existing) {
        if (!isSameOrderRequest(existing, input)) {
          throw new IdempotencyKeyReusedError();
        }
        return { order: toOrderDetail(existing), replayed: true };
      }
    }

    const { customer, coupon, vatRateBps, pricing } =
      await this.priceBasket(input);

    await this.reserveStock(input.items);

    const windowSeconds = this.config.get('PAYMENT_WINDOW_SECONDS', {
      infer: true,
    });
    const expiresAt = new Date(Date.now() + windowSeconds * 1000);
    const order = await this.txHost.tx.order.create({
      data: {
        customerId: customer.id,
        customerEmail: customer.email,
        deliveryCountry: customer.deliveryCountry,
        currency: customer.orderCurrency,
        vatRateBps,
        couponId: coupon?.id,
        couponCode: coupon?.code,
        couponPercentage: coupon?.discountPercentage,
        subtotalNet: pricing.subtotalNet,
        discountTotal: pricing.discountTotal,
        vatTotal: pricing.vatTotal,
        total: pricing.total,
        expiresAt,
        idempotencyKey,
        items: { create: pricing.lines.map(toOrderItem) },
      },
    });

    if (coupon && !(await this.customers.reserveCoupon(coupon.id, order.id))) {
      // Taken since priceBasket read it: report why, as the quote would now.
      await this.usableCoupon(customer, coupon.code);
      throw new CouponInUseError(coupon.code);
    }

    // Keyed by order, so the sweeper can find this job instead of adding another.
    await this.queue.send(
      Queues.orderExpire,
      { orderId: order.id },
      { startAfter: expiresAt, singletonKey: order.id },
    );

    return { order: await this.getDetail(order.id), replayed: false };
  }

  /**
   * Expires an unpaid order whose payment window has passed: cancels it, releases
   * its stock and coupon, and counts it as abandoned for the customer. Called by
   * the order.expire job and the sweeper.
   *
   * Returns false, changing nothing, if the order is paid, already expired or not
   * yet due. The status change is a compare-and-set, so a repeat (at-least-once
   * jobs, job and sweeper together) releases nothing twice, and a payment racing
   * it cannot both succeed: payment requires `expiresAt > now`, expiry `<= now`.
   */
  @Transactional()
  async expire(orderId: string): Promise<boolean> {
    const now = new Date();
    const expired = await this.transition(
      orderId,
      ['pending', 'failed'],
      { paymentStatus: 'expired', status: 'cancelled', cancelledAt: now },
      { expiresAt: { lte: now } },
    );
    if (!expired) return false;

    const order = await this.txHost.tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    // Same product order as create(), so the two cannot deadlock.
    const items = [...order.items].sort((a, b) =>
      a.productId.localeCompare(b.productId),
    );
    for (const item of items) {
      await this.catalog.releaseStock(item.productId, item.quantity);
    }
    await this.customers.releaseCoupon(order.id);
    await this.customers.incrementAbandoned(order.customerId);
    return true;
  }

  /**
   * Sweeper safety net: makes sure every overdue unpaid order has an
   * `order.expire` job due now. An order whose job is still queued (late, or
   * waiting to retry) has it moved to now; one whose job is gone (lost, or failed
   * for good) gets a new one. Never more than one queued job per order, however
   * often this runs. Returns the orders that needed a new job.
   */
  async queueOverdueExpiries(): Promise<string[]> {
    const requeued: string[] = [];
    for (const orderId of await this.findOverdueIds()) {
      const { inserted } = await this.queue.upsert(
        Queues.orderExpire,
        { orderId },
        { singletonKey: orderId, startAfter: new Date() },
      );
      if (inserted) requeued.push(orderId);
    }
    return requeued;
  }

  /** Returns ids of unpaid orders past their deadline, oldest deadline first. */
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

  // ---------------------------------------------------------------- checkout

  /**
   * The checks and pricing shared by quote() and create(), so the preview and the
   * order can never disagree. Reads only; create() reserves stock and the coupon
   * atomically afterwards, because both can change between the two calls.
   */
  private async priceBasket(input: CreateOrderInput): Promise<PricedBasket> {
    const customer = await this.customers.findByEmail(input.email);
    if (!customer) throw new CustomerNotFoundError(input.email);

    const lines = await this.toPricingLines(input.items, customer);
    const coupon = input.couponCode
      ? await this.usableCoupon(customer, input.couponCode)
      : null;
    const vatRateBps = VAT_RATE_BPS[customer.deliveryCountry];
    const pricing = priceOrder({ lines, vatRateBps, coupon });
    return { customer, coupon, vatRateBps, pricing };
  }

  /**
   * Each line must name an existing product with a price in the customer's
   * currency and enough stock (unless it may be sold out of stock). All failing
   * lines of the first kind of problem are reported together.
   */
  private async toPricingLines(
    items: CreateOrderInput['items'],
    customer: Customer,
  ): Promise<PricingLineInput[]> {
    const currency = customer.orderCurrency;
    const products = new Map(
      (await this.catalog.findMany(items.map((i) => i.productId))).map((p) => [
        p.id,
        p,
      ]),
    );

    const unknown: LineProblem[] = [];
    const unpriced: LineProblem[] = [];
    const outOfStock: LineProblem[] = [];
    const lines: PricingLineInput[] = [];

    items.forEach(({ productId, quantity }, index) => {
      const product = products.get(productId);
      if (!product) {
        unknown.push({ index, productId, message: 'Unknown product' });
        return;
      }
      const unitPriceNet = priceIn(product, currency);
      if (unitPriceNet === null) {
        unpriced.push({
          index,
          productId,
          productName: product.name,
          message: `Not sold in ${currency}`,
        });
        return;
      }
      if (product.inStock < quantity && !product.allowSellingWhenOutOfStock) {
        outOfStock.push({
          index,
          productId,
          productName: product.name,
          message: `Only ${Math.max(product.inStock, 0)} in stock`,
        });
      }
      lines.push({
        productId,
        productName: product.name,
        category: product.category,
        quantity,
        unitPriceNet,
      });
    });

    if (unknown.length) throw new ProductNotFoundError(unknown);
    if (unpriced.length)
      throw new ProductNotSoldInCurrencyError(currency, unpriced);
    if (outOfStock.length) throw new OutOfStockError(outOfStock);
    return lines;
  }

  /**
   * The order created with this idempotency key, if any. First takes a lock on the
   * key until this transaction ends: a concurrent request with the same key waits
   * here, then finds the order the first one committed instead of creating a
   * second one. (The unique index on the key is only the last line of defence.)
   */
  private async findByIdempotencyKey(key: string) {
    await this.txHost.tx
      .$executeRaw`SELECT pg_advisory_xact_lock(${IDEMPOTENCY_LOCK_SPACE}::int, hashtext(${key}))`;
    return this.txHost.tx.order.findUnique({
      where: { idempotencyKey: key },
      include: orderDetailInclude,
    });
  }

  /**
   * Reserves stock for every line, or throws OutOfStockError naming each line
   * that lost a race since priceBasket read the stock. Products are updated in
   * id order, so two orders that share products cannot deadlock.
   */
  private async reserveStock(items: CreateOrderInput['items']): Promise<void> {
    const failed: { index: number; productId: string }[] = [];
    const byProductId = items
      .map((item, index) => ({ ...item, index }))
      .sort((a, b) => a.productId.localeCompare(b.productId));
    for (const { productId, quantity, index } of byProductId) {
      if (!(await this.catalog.reserveStock(productId, quantity))) {
        failed.push({ index, productId });
      }
    }
    if (!failed.length) return;

    const products = new Map(
      (await this.catalog.findMany(failed.map((f) => f.productId))).map((p) => [
        p.id,
        p,
      ]),
    );
    throw new OutOfStockError(
      failed
        .sort((a, b) => a.index - b.index)
        .map(({ index, productId }) => {
          const product = products.get(productId);
          return {
            index,
            productId,
            productName: product?.name,
            message: `Only ${Math.max(product?.inStock ?? 0, 0)} in stock`,
          };
        }),
    );
  }

  /** The customer's coupon with this code, if it can be used right now. */
  private async usableCoupon(
    customer: Customer,
    code: string,
  ): Promise<CustomerCoupon> {
    const coupon = await this.customers.findCoupon(customer.id, code);
    if (!coupon) throw new CouponNotFoundError(code);
    if (coupon.expired) throw new CouponExpiredError(coupon.code);
    if (coupon.redeemedByOrderId) throw new CouponAlreadyUsedError(coupon.code);
    if (coupon.reservedByOrderId) throw new CouponInUseError(coupon.code);
    return coupon;
  }

  // ------------------------------------------- status transitions (used by payments)

  /** What a payment needs to know about an order; null if there is none. */
  async findPaymentState(orderId: string) {
    return this.txHost.tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        customerId: true,
        paymentStatus: true,
        expiresAt: true,
        total: true,
      },
    });
  }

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
