import { defineConfig } from 'vitest/config';

// Integration tests: real Postgres (Testcontainers, needs Docker) and the real Nest app.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-database.ts'],
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
