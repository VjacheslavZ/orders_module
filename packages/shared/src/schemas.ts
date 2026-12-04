import { z } from 'zod';
import { PaymentOutcome } from './enums.js';

/** Email is the customer identifier for this assessment (no auth). */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const orderLineInputSchema = z.object({
  productId: z.string().min(1),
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
  cursor: z.string().optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

/** Header sent with POST requests that must not be applied twice. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
