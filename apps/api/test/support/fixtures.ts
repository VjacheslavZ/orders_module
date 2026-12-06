import type { Prisma } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { PRODUCT } from './seed-ids.js';

const MINUTE = 60_000;

type OrderOverrides = Partial<
  Pick<
    Prisma.OrderUncheckedCreateInput,
    'status' | 'paymentStatus' | 'expiresAt' | 'paidAt' | 'createdAt'
  >
> & {
  /** A seeded customer's email (default: alice@example.com, GB / GBP). */
  customerEmail?: string;
};

/**
 * Inserts an order directly, bypassing the API: one oak desk at the seeded GBP price
 * with GB VAT (20%). For arranging read-side tests; it does not reserve stock or coupons.
 */
export async function insertOrder(
  prisma: PrismaService,
  overrides: OrderOverrides = {},
) {
  const { customerEmail = 'alice@example.com', ...fields } = overrides;
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { email: customerEmail },
  });
  const unitPriceNet = 24_999;
  const vat = 5_000; // 20% of 249.99, rounded half-up
  return prisma.order.create({
    data: {
      customerId: customer.id,
      customerEmail: customer.email,
      deliveryCountry: customer.deliveryCountry,
      currency: customer.orderCurrency,
      vatRateBps: 2_000,
      subtotalNet: unitPriceNet,
      discountTotal: 0,
      vatTotal: vat,
      total: unitPriceNet + vat,
      expiresAt: new Date(Date.now() + 10 * MINUTE),
      ...fields,
      items: {
        create: {
          productId: PRODUCT.oakDesk,
          productName: 'Oak desk',
          category: 'furniture',
          quantity: 1,
          unitPriceNet,
          lineNet: unitPriceNet,
          discount: 0,
          vat,
          lineTotal: unitPriceNet + vat,
        },
      },
    },
  });
}

export const minutesFromNow = (minutes: number) =>
  new Date(Date.now() + minutes * MINUTE);
