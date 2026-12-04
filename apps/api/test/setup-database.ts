/**
 * Runs before each test file (setupFiles): copies the seeded template into a new
 * database for this file and points the app at it. Files run in parallel without
 * sharing rows, and every file starts from the seed data.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { inject } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';

const database = `test_${randomUUID().replaceAll('-', '')}`;

const admin = new PrismaClient({
  adapter: new PrismaPg({ connectionString: inject('adminDatabaseUrl') }),
});
try {
  await admin.$executeRawUnsafe(
    `CREATE DATABASE "${database}" TEMPLATE "${inject('templateDatabase')}"`,
  );
} finally {
  await admin.$disconnect();
}

const url = new URL(inject('adminDatabaseUrl'));
url.pathname = `/${database}`;

// Set before the app modules are imported: ConfigModule reads the environment then.
// Explicit values also win over a developer's local .env file.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: url.toString(),
  PAYMENT_WINDOW_SECONDS: '600',
  EMAIL_FAILURE_RATE: '0',
  REFUND_FAILURE_RATE: '0',
});
