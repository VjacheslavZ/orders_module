import { ErrorCode, type ApiErrorDetail } from '@orders/shared';
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
} from '../../common/errors/app-error.js';

export class OrderNotFoundError extends NotFoundError {
  constructor(orderId: string) {
    super(ErrorCode.ORDER_NOT_FOUND, `Order ${orderId} not found`);
  }
}

// --------------------------------------------------------------- checkout

export class CustomerNotFoundError extends BusinessRuleError {
  constructor(email: string) {
    super(ErrorCode.CUSTOMER_NOT_FOUND, `No customer with email ${email}`, [
      { path: 'email', message: 'Unknown customer' },
    ]);
  }
}

/** A problem with one or more basket lines; `details` points at each line. */
const lineDetails = (
  lines: { index: number; message: string }[],
): ApiErrorDetail[] =>
  lines.map(({ index, message }) => ({
    path: `items.${index}.productId`,
    message,
  }));

/** Names the products for people; an unknown product has only its id. */
const summary = (prefix: string, lines: LineProblem[]) =>
  `${prefix}: ${lines.map((l) => l.productName ?? l.productId).join(', ')}`;

export interface LineProblem {
  index: number;
  productId: string;
  /** Absent when the product does not exist. */
  productName?: string;
  message: string;
}

export class ProductNotFoundError extends BusinessRuleError {
  constructor(lines: LineProblem[]) {
    super(
      ErrorCode.PRODUCT_NOT_FOUND,
      summary('Unknown products', lines),
      lineDetails(lines),
    );
  }
}

export class ProductNotSoldInCurrencyError extends BusinessRuleError {
  constructor(currency: string, lines: LineProblem[]) {
    super(
      ErrorCode.PRODUCT_NOT_SOLD_IN_CURRENCY,
      summary(`Not sold in ${currency}`, lines),
      lineDetails(lines),
    );
  }
}

export class OutOfStockError extends ConflictError {
  constructor(lines: LineProblem[]) {
    super(
      ErrorCode.OUT_OF_STOCK,
      summary('Not enough stock', lines),
      lineDetails(lines),
    );
  }
}

const couponDetail = (message: string): ApiErrorDetail[] => [
  { path: 'couponCode', message },
];

export class CouponNotFoundError extends BusinessRuleError {
  constructor(code: string) {
    super(
      ErrorCode.COUPON_NOT_FOUND,
      `Coupon ${code} not found for this customer`,
      couponDetail('Unknown coupon'),
    );
  }
}

export class CouponExpiredError extends BusinessRuleError {
  constructor(code: string) {
    super(
      ErrorCode.COUPON_EXPIRED,
      `Coupon ${code} has expired`,
      couponDetail('Expired'),
    );
  }
}

export class CouponAlreadyUsedError extends BusinessRuleError {
  constructor(code: string) {
    super(
      ErrorCode.COUPON_ALREADY_USED,
      `Coupon ${code} has already been used`,
      couponDetail('Already used'),
    );
  }
}

export class CouponInUseError extends ConflictError {
  constructor(code: string) {
    super(
      ErrorCode.COUPON_IN_USE,
      `Coupon ${code} is held by an unpaid order; it becomes available again if that order expires`,
      couponDetail('Held by an unpaid order'),
    );
  }
}

export class IdempotencyKeyReusedError extends BusinessRuleError {
  constructor() {
    super(
      ErrorCode.IDEMPOTENCY_KEY_REUSED,
      'This Idempotency-Key was already used for a different order; send a new key for a new order',
      [
        {
          path: 'idempotency-key',
          message: 'Already used for a different request',
        },
      ],
    );
  }
}
