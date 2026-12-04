import { ErrorCode, type ApiErrorDetail } from '@orders/shared';

/**
 * Base class for expected errors. Services throw these instead of Nest HTTP
 * exceptions; ApiExceptionFilter turns them into the shared ApiErrorBody.
 * Free of Nest imports, so pure code (e.g. pricing) can throw them too.
 */
export abstract class AppError extends Error {
  abstract readonly status: number;

  constructor(
    readonly code: string,
    message: string,
    readonly details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** 404: the resource does not exist. */
export class NotFoundError extends AppError {
  readonly status = 404;
}

/**
 * 409: the request is valid but conflicts with the current state, e.g. the last
 * item was just sold, the coupon is already used, the order is no longer payable.
 */
export class ConflictError extends AppError {
  readonly status = 409;
}

/**
 * 422: the request is well-formed but breaks a business rule that retrying will
 * not fix, e.g. an expired coupon or a product not sold in the customer's currency.
 */
export class BusinessRuleError extends AppError {
  readonly status = 422;
}

/** 400: the request does not match its schema. */
export class RequestValidationError extends AppError {
  readonly status = 400;

  constructor(details: ApiErrorDetail[]) {
    super(
      ErrorCode.VALIDATION_FAILED,
      details
        .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
        .join('; '),
      details,
    );
  }
}
