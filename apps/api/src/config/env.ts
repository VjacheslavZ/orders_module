import { z } from 'zod';

const rate = z.coerce.number().min(0).max(1);

/** Environment is validated once at startup; the app refuses to boot on bad config. */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  DATABASE_URL: z.url(),
  PORT: z.coerce.number().int().positive().default(3001),
  PAYMENT_WINDOW_SECONDS: z.coerce.number().int().positive().default(600),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  EMAIL_FROM: z.string().default('Orders <orders@example.test>'),
  EMAIL_FAILURE_RATE: rate.default(0),
  REFUND_FAILURE_RATE: rate.default(0),
});

export type Env = z.infer<typeof envSchema>;

export const validateEnv = (raw: Record<string, unknown>): Env =>
  envSchema.parse(raw);
