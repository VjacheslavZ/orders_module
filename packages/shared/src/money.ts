import type { Currency } from './enums.js';
import type { MinorUnits } from './dto.js';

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
