/**
 * Pure pricing engine. No I/O, integers only (minor units).
 *
 * Rules (see README "Business assumptions"):
 *  - lineNet  = unitPriceNet x quantity
 *  - discount = coupon % of lineNet, only on lines the coupon applies to
 *               (coupon.category === null -> every line)
 *  - vat      = vatRate x (lineNet - discount)
 *  - rounding = half-up, per line, so line amounts always add up to totals
 */
import { ErrorCode, type ProductCategory } from '@orders/shared';
import { BusinessRuleError } from '../../../common/errors/app-error.js';

export interface PricingLineInput {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  quantity: number;
  unitPriceNet: number;
}

export interface PricingCoupon {
  code: string;
  discountPercentage: number;
  category: ProductCategory | null;
}

export interface PricedLine extends PricingLineInput {
  lineNet: number;
  discount: number;
  vat: number;
  lineTotal: number;
}

export interface PricingResult {
  lines: PricedLine[];
  subtotalNet: number;
  discountTotal: number;
  vatTotal: number;
  total: number;
}

export class CouponNotApplicableError extends BusinessRuleError {
  constructor(readonly couponCode: string) {
    super(
      ErrorCode.COUPON_NOT_APPLICABLE,
      `Coupon ${couponCode} does not apply to any item in this order`,
      [{ path: 'couponCode', message: 'Matches no item in the basket' }],
    );
  }
}

/** round(a * b / d) half-up, for non-negative integers. */
export const mulDivHalfUp = (a: number, b: number, d: number): number =>
  Math.floor((2 * a * b + d) / (2 * d));

const couponApplies = (coupon: PricingCoupon, line: PricingLineInput) =>
  coupon.category === null || coupon.category === line.category;

export function priceOrder(input: {
  lines: PricingLineInput[];
  vatRateBps: number;
  coupon?: PricingCoupon | null;
}): PricingResult {
  const { lines, vatRateBps, coupon } = input;

  if (coupon && !lines.some((line) => couponApplies(coupon, line))) {
    throw new CouponNotApplicableError(coupon.code);
  }

  const priced = lines.map((line): PricedLine => {
    const lineNet = line.unitPriceNet * line.quantity;
    const discount =
      coupon && couponApplies(coupon, line)
        ? mulDivHalfUp(lineNet, coupon.discountPercentage, 100)
        : 0;
    const vat = mulDivHalfUp(lineNet - discount, vatRateBps, 10_000);
    return {
      ...line,
      lineNet,
      discount,
      vat,
      lineTotal: lineNet - discount + vat,
    };
  });

  const sum = (pick: (l: PricedLine) => number) =>
    priced.reduce((acc, l) => acc + pick(l), 0);

  return {
    lines: priced,
    subtotalNet: sum((l) => l.lineNet),
    discountTotal: sum((l) => l.discount),
    vatTotal: sum((l) => l.vat),
    total: sum((l) => l.lineTotal),
  };
}
