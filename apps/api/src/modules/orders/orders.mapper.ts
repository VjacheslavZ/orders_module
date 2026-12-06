import type {
  OrderDetailDto,
  OrderLineDto,
  OrderSummaryDto,
  QuoteDto,
} from '@orders/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PricedBasket } from './orders.service.js';
import type { PricedLine } from './pricing/pricing.js';

export const orderDetailInclude = {
  items: { orderBy: { productName: 'asc' } },
  paymentAttempts: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

type OrderRow = Prisma.OrderGetPayload<object>;
type OrderDetailRow = Prisma.OrderGetPayload<{
  include: typeof orderDetailInclude;
}>;

const formatNumber = (n: number) => `ORD-${String(n).padStart(6, '0')}`;

export function toOrderSummary(order: OrderRow): OrderSummaryDto {
  return {
    id: order.id,
    number: formatNumber(order.number),
    customerEmail: order.customerEmail,
    status: order.status,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    total: order.total,
    createdAt: order.createdAt.toISOString(),
  };
}

export function availableActions(
  order: OrderRow,
  now = new Date(),
): OrderDetailDto['availableActions'] {
  const actions: OrderDetailDto['availableActions'] = [];
  const payable =
    (order.paymentStatus === 'pending' || order.paymentStatus === 'failed') &&
    order.expiresAt > now;
  if (payable) actions.push('pay');
  if (
    order.paymentStatus === 'paid' ||
    order.paymentStatus === 'refund_failed'
  ) {
    actions.push('refund');
  }
  return actions;
}

export function toOrderDetail(order: OrderDetailRow): OrderDetailDto {
  const lines: OrderLineDto[] = order.items.map((item) => ({
    productId: item.productId,
    productName: item.productName,
    category: item.category,
    quantity: item.quantity,
    unitPriceNet: item.unitPriceNet,
    lineNet: item.lineNet,
    discount: item.discount,
    vat: item.vat,
    lineTotal: item.lineTotal,
  }));
  return {
    ...toOrderSummary(order),
    deliveryCountry: order.deliveryCountry,
    vatRateBps: order.vatRateBps,
    couponCode: order.couponCode,
    subtotalNet: order.subtotalNet,
    discountTotal: order.discountTotal,
    vatTotal: order.vatTotal,
    expiresAt: order.expiresAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    refundedAt: order.refundedAt?.toISOString() ?? null,
    lines,
    paymentAttempts: order.paymentAttempts.map((a) => ({
      id: a.id,
      outcome: a.outcome,
      createdAt: a.createdAt.toISOString(),
    })),
    availableActions: availableActions(order),
  };
}

/** Price snapshot of one line, stored with the order. */
export const toOrderItem = (
  line: PricedLine,
): Prisma.OrderItemUncheckedCreateWithoutOrderInput => ({
  productId: line.productId,
  productName: line.productName,
  category: line.category,
  quantity: line.quantity,
  unitPriceNet: line.unitPriceNet,
  lineNet: line.lineNet,
  discount: line.discount,
  vat: line.vat,
  lineTotal: line.lineTotal,
});

const toLine = (line: PricedLine): OrderLineDto => ({
  productId: line.productId,
  productName: line.productName,
  category: line.category,
  quantity: line.quantity,
  unitPriceNet: line.unitPriceNet,
  lineNet: line.lineNet,
  discount: line.discount,
  vat: line.vat,
  lineTotal: line.lineTotal,
});

/** Lines stay in the order the customer added them. */
export function toQuote({
  customer,
  coupon,
  vatRateBps,
  pricing,
}: PricedBasket): QuoteDto {
  return {
    deliveryCountry: customer.deliveryCountry,
    currency: customer.orderCurrency,
    vatRateBps,
    couponCode: coupon?.code ?? null,
    subtotalNet: pricing.subtotalNet,
    discountTotal: pricing.discountTotal,
    vatTotal: pricing.vatTotal,
    total: pricing.total,
    lines: pricing.lines.map(toLine),
  };
}
