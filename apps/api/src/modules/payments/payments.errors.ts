import { ErrorCode } from '@orders/shared';
import {
  BusinessRuleError,
  ConflictError,
} from '../../common/errors/app-error.js';

export class OrderAlreadyPaidError extends ConflictError {
  constructor(orderId: string) {
    super(ErrorCode.ORDER_ALREADY_PAID, `Order ${orderId} is already paid`);
  }
}

export class OrderExpiredError extends ConflictError {
  constructor(orderId: string) {
    super(
      ErrorCode.ORDER_EXPIRED,
      `Order ${orderId} was not paid within its payment window and is cancelled`,
    );
  }
}

export class OrderNotPaidError extends ConflictError {
  constructor(orderId: string) {
    super(
      ErrorCode.ORDER_NOT_PAID,
      `Order ${orderId} was never paid, so there is nothing to refund`,
    );
  }
}

export class OrderAlreadyRefundedError extends ConflictError {
  constructor(orderId: string) {
    super(
      ErrorCode.ORDER_ALREADY_REFUNDED,
      `Order ${orderId} has already been refunded`,
    );
  }
}

export class PaymentIdempotencyKeyReusedError extends BusinessRuleError {
  constructor() {
    super(
      ErrorCode.IDEMPOTENCY_KEY_REUSED,
      'This Idempotency-Key was already used for a different payment; send a new key for a new attempt',
      [
        {
          path: 'idempotency-key',
          message: 'Already used for a different request',
        },
      ],
    );
  }
}
