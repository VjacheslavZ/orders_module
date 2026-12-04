import type {
  OrderDetailDto,
  OrderLineDto,
  OrderSummaryDto,
} from '@orders/shared';
import type { Prisma } from '../../generated/prisma/client.js';

export const orderDetailInclude = {
  items: { orderBy: { productName: 'asc' } },
  paymentAttempts: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

type OrderRow = Prisma.OrderGetPayload<object>;
type OrderDetailRow = Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>;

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
  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refund_failed') {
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
