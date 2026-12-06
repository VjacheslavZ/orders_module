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
