/**
 * Domain enums. Kept as `as const` objects so they work as values in the
 * API, the worker and the browser, and as union types in TypeScript.
 */

export const Country = { GB: 'GB', IE: 'IE' } as const;
export type Country = (typeof Country)[keyof typeof Country];

export const Currency = { GBP: 'GBP', EUR: 'EUR' } as const;
export type Currency = (typeof Currency)[keyof typeof Currency];

export const ProductCategory = {
  furniture: 'furniture',
  electronics: 'electronics',
} as const;
export type ProductCategory =
  (typeof ProductCategory)[keyof typeof ProductCategory];

/** Business view of the order. */
export const OrderStatus = {
  awaiting_payment: 'awaiting_payment',
  confirmed: 'confirmed',
  cancelled: 'cancelled',
  refunded: 'refunded',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

/**
 * Money view of the order.
 * pending -> failed (retry allowed) -> paid -> refund_pending -> refunded
 * pending | failed -> expired (10 minutes after creation)
 */
export const PaymentStatus = {
  pending: 'pending',
  failed: 'failed',
  paid: 'paid',
  expired: 'expired',
  refund_pending: 'refund_pending',
  refund_failed: 'refund_failed',
  refunded: 'refunded',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentOutcome = { success: 'success', failure: 'failure' } as const;
export type PaymentOutcome =
  (typeof PaymentOutcome)[keyof typeof PaymentOutcome];

/** Standard VAT rates in basis points (2000 = 20.00%). */
export const VAT_RATE_BPS: Record<Country, number> = {
  GB: 2000,
  IE: 2300,
};

/**
 * Country -> its usual currency. The shop shows prices for a chosen delivery country in this
 * currency; an order is always priced in the customer's own `orderCurrency`.
 */
export const COUNTRY_CURRENCY: Record<Country, Currency> = {
  GB: 'GBP',
  IE: 'EUR',
};

/** Unpaid orders expire this long after creation. */
export const PAYMENT_WINDOW_SECONDS = 10 * 60;
