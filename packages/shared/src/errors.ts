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

  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
  COUPON_NOT_APPLICABLE: 'COUPON_NOT_APPLICABLE',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
