import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode, type ApiErrorBody } from '@orders/shared';
import { AppError } from './app-error.js';

/**
 * Maps anything thrown while handling a request to the shared error body.
 * Unknown errors become a generic 500 so internals never reach the client.
 */
export function toApiError(exception: unknown): ApiErrorBody {
  if (exception instanceof AppError) {
    return {
      statusCode: exception.status,
      code: exception.code,
      message: exception.message,
      ...(exception.details && { details: exception.details }),
    };
  }

  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    return {
      statusCode,
      code: codeForStatus(statusCode),
      message: messageOf(exception.getResponse(), statusCode),
    };
  }

  return {
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    code: ErrorCode.INTERNAL_ERROR,
    message: 'Internal server error',
  };
}

/** HTTP status name as the code: 404 → NOT_FOUND, 501 → NOT_IMPLEMENTED. */
const codeForStatus = (status: number): string =>
  (HttpStatus[status] as string | undefined) ?? `HTTP_${status}`;

function messageOf(response: string | object, status: number): string {
  if (typeof response === 'string') return response;
  const { message } = response as { message?: unknown };
  if (typeof message === 'string') return message;
  if (Array.isArray(message)) return message.join('; ');
  return codeForStatus(status);
}
