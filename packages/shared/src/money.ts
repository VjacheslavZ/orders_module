import type { Currency } from './enums.js';
import type { MinorUnits } from './dto.js';

/** round(a * b / d) half-up, for non-negative integers. */
export const mulDivHalfUp = (a: number, b: number, d: number): number =>
  Math.floor((2 * a * b + d) / (2 * d));

/**
 * VAT on a net amount, rounded half-up. The one VAT rule: the pricing engine applies
 * it per order line, and the shop uses it to show prices including VAT.
 */
export const vatOn = (net: MinorUnits, vatRateBps: number): MinorUnits =>
  mulDivHalfUp(net, vatRateBps, 10_000);

/**
 * Formats integer minor units (pence / cents) for display, e.g. `£8.99` or `€39.99`.
 * Shared so the web app and the emails show the same amounts.
 */
export const formatMoney = (minor: MinorUnits, currency: Currency): string =>
  new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', {
    style: 'currency',
    currency,
  }).format(minor / 100);

/** Formats basis points as a whole percentage, e.g. 2000 -> `20%`. */
export const formatPercent = (bps: number): string =>
  `${(bps / 100).toFixed(0)}%`;
