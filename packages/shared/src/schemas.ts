import { z } from 'zod';
import { PaymentOutcome } from './enums.js';

/**
 * Ids of orders, products, customers, coupons, etc. are Postgres uuid columns: anything else is
 * rejected here (400) instead of failing in the database (500). `guid` accepts every
 * 8-4-4-4-12 hex value, like Postgres; `uuid` would also check the RFC version bits.
 */
export const idSchema = z.guid({ error: 'Must be a UUID' });

/** Route params of /orders/:id and /orders/:orderId/... */
export const orderIdParamsSchema = z.object({ id: idSchema });
export const orderRouteParamsSchema = z.object({ orderId: idSchema });

/** Email is the customer identifier for this assessment (no auth). */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const orderLineInputSchema = z.object({
  productId: idSchema,
  quantity: z.int().min(1).max(100),
});

/** Body of POST /orders/quote and POST /orders. */
export const createOrderSchema = z.object({
  email: emailSchema,
  items: z
    .array(orderLineInputSchema)
    .min(1)
    .max(50)
    .refine(
      (items) => new Set(items.map((i) => i.productId)).size === items.length,
      { message: 'Each product may appear only once; use quantity instead' },
    ),
  couponCode: z.string().trim().min(1).optional(),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

/** Body of POST /orders/:id/payments (simulated provider outcome). */
export const payOrderSchema = z.object({
  outcome: z.enum([PaymentOutcome.success, PaymentOutcome.failure]),
});
export type PayOrderInput = z.infer<typeof payOrderSchema>;

/** Query of GET /orders. */
export const listOrdersQuerySchema = z.object({
  email: emailSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Id of the last order of the previous page (`nextCursor`). */
  cursor: idSchema.optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

/** Header sent with POST requests that must not be applied twice. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
/** Any unique string per attempt; clients typically send a UUID. */
export const idempotencyKeySchema = z.string().trim().min(1).max(255);
/** Set to `true` on a response that replays an earlier request with the same key. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';
