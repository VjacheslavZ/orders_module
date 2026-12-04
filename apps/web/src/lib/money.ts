import type { Currency } from '@orders/shared'

/** Formats integer minor units (pence / cents) for display. */
export const formatMoney = (minor: number, currency: Currency) =>
  new Intl.NumberFormat(currency === 'GBP' ? 'en-GB' : 'en-IE', {
    style: 'currency',
    currency,
  }).format(minor / 100)

export const formatPercent = (bps: number) => `${(bps / 100).toFixed(0)}%`
