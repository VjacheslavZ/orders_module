import { mulDivHalfUp, VAT_RATE_BPS, vatOn } from '@orders/shared';
import {
  CouponNotApplicableError,
  priceOrder,
  type PricingLineInput,
} from './pricing.js';

const desk: PricingLineInput = {
  productId: 'desk',
  productName: 'Desk',
  category: 'furniture',
  quantity: 1,
  unitPriceNet: 10_000,
};
const laptop: PricingLineInput = {
  productId: 'laptop',
  productName: 'Laptop',
  category: 'electronics',
  quantity: 2,
  unitPriceNet: 50_000,
};
const mug: PricingLineInput = {
  productId: 'mug',
  productName: 'Mug',
  category: null,
  quantity: 3,
  unitPriceNet: 899,
};

describe('priceOrder', () => {
  it('adds GB VAT (20%) with no coupon', () => {
    const result = priceOrder({ lines: [desk], vatRateBps: VAT_RATE_BPS.GB });
    expect(result).toMatchObject({
      subtotalNet: 10_000,
      discountTotal: 0,
      vatTotal: 2_000,
      total: 12_000,
    });
  });

  it('adds IE VAT (23%)', () => {
    const result = priceOrder({ lines: [desk], vatRateBps: VAT_RATE_BPS.IE });
    expect(result.vatTotal).toBe(2_300);
    expect(result.total).toBe(12_300);
  });

  it('applies a whole-order coupon (category null) to every line, before VAT', () => {
    const result = priceOrder({
      lines: [desk, mug],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { code: 'WELCOME10', discountPercentage: 10, category: null },
    });
    // desk: 10000 - 1000 = 9000 + 1800 VAT; mug: 2697 - 270 = 2427 + 485 VAT
    expect(result.lines.map((l) => l.discount)).toEqual([1_000, 270]);
    expect(result.discountTotal).toBe(1_270);
    expect(result.vatTotal).toBe(1_800 + 485);
    expect(result.total).toBe(9_000 + 1_800 + 2_427 + 485);
  });

  it('applies a category coupon only to lines in that category', () => {
    const result = priceOrder({
      lines: [desk, laptop],
      vatRateBps: VAT_RATE_BPS.GB,
      coupon: { code: 'FURNITURE20', discountPercentage: 20, category: 'furniture' },
    });
    expect(result.lines.find((l) => l.productId === 'desk')?.discount).toBe(2_000);
    expect(result.lines.find((l) => l.productId === 'laptop')?.discount).toBe(0);
  });

  it('rejects a category coupon when no line is in that category', () => {
    expect(() =>
      priceOrder({
        lines: [mug],
        vatRateBps: VAT_RATE_BPS.GB,
        coupon: { code: 'TECH15', discountPercentage: 15, category: 'electronics' },
      }),
    ).toThrow(CouponNotApplicableError);
  });

  it('keeps totals equal to the sum of lines', () => {
    const result = priceOrder({
      lines: [desk, laptop, mug],
      vatRateBps: VAT_RATE_BPS.IE,
      coupon: { code: 'LOYAL25', discountPercentage: 25, category: null },
    });
    const sum = result.lines.reduce((acc, l) => acc + l.lineTotal, 0);
    expect(result.total).toBe(sum);
    expect(result.total).toBe(result.subtotalNet - result.discountTotal + result.vatTotal);
  });
});

describe('mulDivHalfUp', () => {
  it('rounds half up', () => {
    expect(mulDivHalfUp(5, 1, 10)).toBe(1); // 0.5 -> 1
    expect(mulDivHalfUp(4, 1, 10)).toBe(0); // 0.4 -> 0
    expect(mulDivHalfUp(2_697, 10, 100)).toBe(270); // 269.7 -> 270
  });
});

describe('vatOn', () => {
  it('applies the country rate, rounded half up', () => {
    expect(vatOn(24_999, VAT_RATE_BPS.GB)).toBe(5_000); // 4999.8
    expect(vatOn(28_999, VAT_RATE_BPS.IE)).toBe(6_670); // 6669.77
    expect(vatOn(0, VAT_RATE_BPS.IE)).toBe(0);
  });
});
