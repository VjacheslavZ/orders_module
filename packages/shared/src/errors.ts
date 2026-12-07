/**
 * Every error response from the API has this body, whatever the cause.
 * Clients branch on `code`; `message` is for people and may change.
 */
export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  /** Per-field problems, for VALIDATION_FAILED. */
  details?: ApiErrorDetail[];
}

export interface ApiErrorDetail {
  /** Dot path of the field, e.g. `items.0.quantity`; empty for the whole request. */
  path: string;
  message: string;
}

/**
 * Codes the API sends. Other HTTP errors use the HTTP status name as their code
 * (e.g. NOT_FOUND for an unknown route, NOT_IMPLEMENTED).
 */
export const ErrorCode = {
  /** 400: the request does not match the schema; see `details`. */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** 400: the body is not valid JSON. */
  BAD_REQUEST: 'BAD_REQUEST',
  /** 500: unexpected failure; the message never contains internals. */
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  /** 404: no order with the id in the URL. */
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',

  // Payment. 409: the order's state does not allow it.
  /** 409: the order is already paid (or refunded). */
  ORDER_ALREADY_PAID: 'ORDER_ALREADY_PAID',
  /** 409: the payment window has closed; the order is (or is about to be) cancelled. */
  ORDER_EXPIRED: 'ORDER_EXPIRED',
  /** 409: a refund was requested for an order that was never paid. */
  ORDER_NOT_PAID: 'ORDER_NOT_PAID',
  /** 409: the order has already been refunded. */
  ORDER_ALREADY_REFUNDED: 'ORDER_ALREADY_REFUNDED',

  // Checkout (quote and create order). 422 = fix the request; 409 = may succeed later.
  /** 422: no customer with this email. */
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  /** 422: unknown product ids; `details` names the lines. */
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  /** 422: products with no price in the customer's currency; `details` names the lines. */
  PRODUCT_NOT_SOLD_IN_CURRENCY: 'PRODUCT_NOT_SOLD_IN_CURRENCY',
  /** 409: not enough stock and the product cannot be sold out of stock; `details` names the lines. */
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  /** 422: the customer has no coupon with this code. */
  COUPON_NOT_FOUND: 'COUPON_NOT_FOUND',
  /** 422: the coupon has expired. */
  COUPON_EXPIRED: 'COUPON_EXPIRED',
  /** 422: the coupon was used by a paid order (coupons are single-use). */
  COUPON_ALREADY_USED: 'COUPON_ALREADY_USED',
  /** 409: an unpaid order holds the coupon; it is released if that order expires. */
  COUPON_IN_USE: 'COUPON_IN_USE',
  /** 422: the coupon's category matches no item in the basket. */
  COUPON_NOT_APPLICABLE: 'COUPON_NOT_APPLICABLE',

  /** 422: the Idempotency-Key was already used for a different request (order or payment). */
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
