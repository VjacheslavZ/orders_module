# AGENTS.md (apps/api)

NestJS 12 (ESM only): relative imports end in `.js`, use `import.meta.dirname` instead of `__dirname`, tests run on Vitest (`vi.fn()`). Docs index: https://docs.nestjs.com/llms.txt

## Layout

- `src/main.ts`: HTTP API (`AppModule`), global prefix `/api`, `PORT` (3001).
- `src/worker.ts`: worker process (`WorkerModule`), no HTTP, consumes pg-boss queues.
- `src/infrastructure/`: config, Prisma, CLS transactions, pg-boss `QueueService`, health.
- `src/modules/{catalog,customers,orders,payments,notifications}`: domain modules.
  Job consumers live in `*.processor.ts` and are registered only through `*.worker.module.ts`.

## Tests

- Unit: `*.spec.ts` next to the code (`pnpm test`), for pure logic such as pricing.
- Integration: `test/**/*.e2e-spec.ts` (`pnpm test:e2e`, needs Docker). Each file gets its own copy of
  the migrated and seeded database (`test/setup-database.ts`); start the real app with
  `createTestApp()` from `test/support/test-app.ts` and call it with supertest. For jobs, start the
  real worker with `startTestWorker()` (`test/support/test-worker.ts`), which, like `createTestApp()`,
  can override a provider (e.g. a fake `RefundProvider`, see `test/refund-worker.e2e-spec.ts`). To change the environment for
  one file (e.g. a short `PAYMENT_WINDOW_SECONDS`), set it, then import those helpers dynamically:
  configuration is read when the app modules load (see `test/expiry-worker.e2e-spec.ts`). For emails,
  `startMailpit()` (`test/support/mailpit.ts`) starts an SMTP server whose inbox tests can read.

## Rules

- Validation: Zod schemas from `@orders/shared` with `@Body({ schema })` / `@Query({ schema })`
  and the global `StandardSchemaValidationPipe`.
- Data access goes through `txHost.tx` (`@nestjs-cls/transactional`), never a raw `PrismaClient`,
  so every call joins the active `@Transactional()` transaction.
- Enqueue with `QueueService.send()`; inside a transaction the job commits with it.
- Status changes are compare-and-set `updateMany` calls (`OrdersService.transition`); never read-then-write.
- Job handlers are at-least-once and must be idempotent.
- No external calls (email, payment provider) inside a database transaction.
- Money is integer minor units.
- Logging: `new Logger(ClassName.name)`. The app logger (`src/infrastructure/logging/`) adds the
  request ID or the job's queue and ID to every line, so never pass them by hand. Jobs log their own
  start, end and failure (`QueueService`).
- Errors: throw `AppError` subclasses (`src/common/errors/app-error.ts`), not Nest HTTP exceptions:
  `NotFoundError` 404 only for the resource in the URL; `ConflictError` 409 (conflicts with the
  current state, retry may differ); `BusinessRuleError` 422 (breaks a rule, including unknown
  customers, products or coupons named in the body; retrying will not help). Errors about basket
  lines or fields carry `details` with the field path (e.g. `items.1.productId`). Add the code to `ErrorCode` in
  `packages/shared/src/errors.ts`. `ApiExceptionFilter` renders every error as `ApiErrorBody`.
