/**
 * Runs once per `pnpm test:e2e`: starts one Postgres container, migrates and seeds a
 * template database with the real CLI commands, and shares its address with the test
 * files. Each test file then gets its own copy (see setup-database.ts).
 */
import { execFileSync } from 'node:child_process';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

const TEMPLATE_DATABASE = 'orders_template';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Connection URL of the `postgres` maintenance database, used to create test databases. */
    adminDatabaseUrl: string;
    /** Migrated and seeded database that every test database is copied from. */
    templateDatabase: string;
  }
}

export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer('postgres:17-alpine')
    .withDatabase(TEMPLATE_DATABASE)
    .withUsername('orders')
    .withPassword('orders')
    .start();

  const prisma = (...args: string[]) =>
    execFileSync('pnpm', ['exec', 'prisma', ...args], {
      cwd: project.config.root,
      env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
      stdio: 'pipe',
    });
  prisma('migrate', 'deploy');
  prisma('db', 'seed');

  const adminUrl = new URL(container.getConnectionUri());
  adminUrl.pathname = '/postgres';
  project.provide('adminDatabaseUrl', adminUrl.toString());
  project.provide('templateDatabase', TEMPLATE_DATABASE);

  return async () => {
    await container.stop();
  };
}
