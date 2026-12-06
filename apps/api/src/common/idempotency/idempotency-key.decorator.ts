import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { IDEMPOTENCY_KEY_HEADER, idempotencyKeySchema } from '@orders/shared';
import { RequestValidationError } from '../errors/app-error.js';

/**
 * The request's optional `Idempotency-Key` header, trimmed; 400 if it is empty or
 * too long. (`@Headers()` takes no schema, so it is validated here.)
 */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const { headers } = ctx
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = headers[IDEMPOTENCY_KEY_HEADER];
    if (raw === undefined) return undefined;

    const parsed = idempotencyKeySchema.safeParse(raw);
    if (!parsed.success) {
      throw new RequestValidationError(
        parsed.error.issues.map((issue) => ({
          path: IDEMPOTENCY_KEY_HEADER,
          message: issue.message,
        })),
      );
    }
    return parsed.data;
  },
);
