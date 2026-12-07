# Orders module

An Orders module for a small e-commerce system: customers browse products, create orders with an optional discount coupon, pay (simulated), get a confirmation email, and can request a full refund. Unpaid orders expire automatically after 10 minutes.

- **Backend:** NestJS 12 + TypeScript, Prisma 7, PostgreSQL 17, pg-boss (job queue in Postgres)
- **Frontend:** React 19 + Vite, TanStack Query, React Router, Tailwind CSS v4 + shadcn/ui
- **Monorepo:** pnpm workspaces: `apps/api`, `apps/web`, `packages/shared`

Architecture details, diagrams and flows: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

> **Status: scaffold.** Infrastructure, data model, seed data, module wiring, read endpoints, the pricing engine and the UI are in place. The write flows (create order, pay, expire, refund, emails) are stubbed and return `501`; see [Implementation status](#implementation-status).

---

## Quick start

**Requirements:** Docker. Running the apps outside Docker also needs Node.js ≥ 22.12 (see `.nvmrc`) and pnpm ≥ 11.

### With Docker (everything, with hot reload)

```bash
docker compose up
```

Open **http://localhost:5174**. The API is at http://localhost:3001/api (health: `/api/health`). Emails arrive at http://localhost:8025 (Mailpit).

| Service | What it runs |
|---|---|
| `postgres`, `mailpit` | Database and local email inbox |
| `setup` | One-shot, on every `up`: `pnpm install`, build `packages/shared`, `prisma generate`, `prisma migrate deploy`, seed if the database is empty |
| `api`, `worker` | The two NestJS processes in watch mode: they restart on change in about 3 s |
| `web` | Vite dev server with HMR |
| `shared` | Rebuilds `packages/shared` on change; the API, worker and web app pick it up |

The source is bind-mounted, so edits on the host apply immediately. `node_modules` lives in Docker volumes because the container needs Linux binaries. After changing dependencies, run `docker compose up` again (`setup` reinstalls).

Useful commands:

```bash
docker compose logs -f api worker               # follow backend logs
docker compose exec api pnpm db:migrate --name <change>   # create a migration
docker compose exec api pnpm db:reset           # drop, migrate and reseed the database
docker compose down -v                          # stop and delete the database and node_modules volumes
```

Simulation settings can be passed from the shell, e.g. `EMAIL_FAILURE_RATE=0.5 PAYMENT_WINDOW_SECONDS=60 docker compose up`.

**Logs.** Each line written while handling a request carries its ID, e.g. `[HTTP] [req 3b1b…] POST /api/orders 201 34ms`. The ID is also sent back in the `X-Request-Id` response header, or taken from the client's header when it is safe to log. Each line written by a job carries its queue and job ID, e.g. `[job refund.process 00c5…] Job done in 19ms`. When a request queues a job, it logs `Queued <queue> job <id>`. To follow an order from the click to the email, search the API logs for the request ID, then the worker logs for the job ID. `LOG_FORMAT=json` writes one JSON object per line, with `requestId`, or `queue` and `jobId`, as fields.

### Without Docker for the apps

```bash
pnpm install
cp apps/api/.env.example apps/api/.env

pnpm infra:up      # PostgreSQL (localhost:5434) + Mailpit only
pnpm db:migrate    # apply Prisma migrations
pnpm db:seed       # seed the existing customers and products

pnpm dev           # API :3001 + worker + web :5174
```

Use one mode at a time: both use the same ports and write to the same build folders.

| Command | What it does |
|---|---|
| `pnpm dev` | Builds `packages/shared`, then runs the API, worker and web app in watch mode |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm --filter api test:e2e` | Integration tests against a real Postgres (Testcontainers, needs Docker) |
| `pnpm --filter web test:e2e` | End-to-end browser test (Playwright) against the running `docker compose up` stack |
| `pnpm lint` / `pnpm typecheck` | oxlint / TypeScript, all packages |
| `pnpm build` | Production build of all packages |
| `pnpm db:reset` | Drop the database, re-run migrations and the seed |
| `pnpm infra:down` | Stop the Docker services |

Ports differ from the defaults (5434, 3001, 5174) so the project can run next to other local projects. Change them in `docker-compose.yml` (`POSTGRES_PORT`), `apps/api/.env` and `apps/web/vite.config.ts`.

### Seed data

`apps/api/prisma/seed-data/{customers,products}.json` follow the data structures from the brief exactly. The seed is idempotent; replace the JSON files with real data and run `pnpm db:seed` again. The sample data covers every business rule:

| Customer | Country / currency | Coupons |
|---|---|---|
| `alice@example.com` | GB / GBP | `WELCOME10` (all), `FURNITURE20` (furniture), `SPRING15` (expired) |
| `bob@example.com` | GB / GBP | none |
| `sean@example.ie` | IE / EUR | `TECH15` (electronics), `OLD5` (expired) |
| `aoife@example.ie` | IE / EUR | `LOYAL25` (all) |

Products include the last item in stock (to try two orders at once), a product that can be sold when out of stock, one that cannot, a GBP-only product, a EUR-only product, and one with no category.

---

## Repository layout

```
apps/
  api/                    NestJS: one codebase, two processes
    src/main.ts           HTTP API
    src/worker.ts         background worker (no HTTP)
    src/infrastructure/   config, Prisma, transactions (CLS), pg-boss QueueService, health
    src/modules/
      catalog/            existing: products, stock reservation
      customers/          existing: lookup by email, coupons, order counters
      orders/             quote, create, list, detail, expiry; pricing engine
      payments/           simulated payments and refunds
      notifications/      email jobs, delivery log, EmailSender port (SMTP → Mailpit)
    prisma/               schema, migrations, seed
  web/                    React SPA: shop → basket/checkout → order detail; orders list
packages/
  shared/                 Zod request schemas, response types, enums, job names and payloads
docker/                   dev image and the setup script used by docker-compose.yml
docs/                     ARCHITECTURE.md, PLAN.md
.github/workflows/ci.yml  CI: lint, typecheck, unit + integration tests, build, migration check
docker-compose.yml        full local stack: postgres, mailpit, setup, api, worker, web, shared
```

---

## Key technical and architectural decisions

1. **One codebase, two processes (API and worker).** The API only handles requests and *sends* jobs. The worker consumes jobs and runs cron schedules. They share the domain modules but are deployed and scaled separately. Background work such as order expiry never depends on a request or an open browser.

2. **PostgreSQL as the only stateful component; pg-boss for jobs.** Jobs are inserted in the same transaction as the business change (`boss.send(..., { db: fromPrisma(tx) })`), so a job exists if and only if the change committed. This removes the dual-write problem without an outbox table or relay, and leaves one database to operate. The trade-offs (shared load, polling latency) and the path to a dedicated broker are discussed in [ARCHITECTURE.md §9](docs/ARCHITECTURE.md#9-why-pg-boss-instead-of-redis--bullmq).

3. **Modular monolith with one-way dependencies.** The `orders`, `payments` and `notifications` modules own their tables. `payments → orders` is the only dependency between them. Notifications are triggered only through queue jobs, whose contracts live in `packages/shared`.

4. **Transactions that span modules.** `@nestjs-cls/transactional` lets one `@Transactional()` method run a single Prisma transaction across services in different modules. External calls (email, payment provider) never happen inside a transaction.

5. **Compare-and-set state changes instead of locks.** Every status change is a conditional `UPDATE … WHERE payment_status IN (…)`. Races such as pay vs. expire, two orders for the last item, or the same coupon on two orders resolve to exactly one winner, and the loser gets HTTP 409. This is safe across any number of API and worker instances.

6. **Expiry with a precise timer plus a safety net.** Each order gets a delayed job created atomically with it. A cron sweeper runs every minute in case a job is missed, and the payment check also enforces `expires_at > now()`.

7. **Reliable emails.** After a successful payment, a confirmation job is queued in the payment transaction. The worker retries failed deliveries with exponential backoff (8 retries, then a dead-letter queue). A `notifications` table, unique on order id + type, prevents duplicate emails on retry. Email failures never affect payment or order status.

8. **Idempotent API.** `POST /orders` and `POST /orders/:id/payments` accept an `Idempotency-Key` header. The web app generates one per checkout or payment attempt, so double clicks and network retries are safe. A repeat returns the original result with `Idempotent-Replayed: true`; the same key with a different request is rejected (422).

9. **Money and pricing.** All amounts are integers in minor units. Pricing is a pure, unit-tested function (`orders/pricing/pricing.ts`). Orders store price, discount, VAT and total snapshots, so later catalogue or VAT changes never alter existing orders.

10. **One source of truth for contracts.** Zod schemas in `packages/shared` validate requests in NestJS (`StandardSchemaValidationPipe`) and type the web client.

    **One error shape.** Every error response is `{ statusCode, code, message, details? }` (`ApiErrorBody` in `packages/shared`). Services throw domain errors (404 not found, 409 conflict with the current state, 422 business rule broken) and one global filter renders them. Validation errors list each failing field in `details`. Unexpected errors become a generic 500 and are logged, so internals never reach the client. Clients branch on `code`.

11. **Frontend.** TanStack Query handles server state and polls the order while its status can still change in the background (expiry, refund). The basket lives in `localStorage` and the server recalculates prices on every quote. The layout is responsive: tables on desktop, cards on mobile.

## Business assumptions

The brief leaves these points open; these are the choices made.

1. **Currency and VAT country.** The order currency is the customer's `orderCurrency`; the VAT country is their `deliveryCountry`.
2. **VAT rates.** Standard rates: **GB 20%**, **IE 23%**. The rate is stored on each order.
3. **Products without a price** in the customer's currency cannot be ordered by that customer.
4. **Calculation order.** The discount is applied to the net price, and VAT is calculated on the discounted amount. Rounding is half-up, per line, so lines always add up to the totals.
5. **Coupon scope.** A coupon with a category discounts only lines in that category. A coupon with `category: null` discounts every line. A coupon that matches no line is rejected.
6. **Coupon use.** One coupon per order. It must belong to the ordering customer and not be expired. Coupons are **single-use**: reserved when the order is created, released if the order expires, and redeemed on payment.
7. **Stock.** Checked in the quote, then reserved when the order is created (unless `allowSellingWhenOutOfStock`) and released when the order expires. Not restocked on refund, because returns are handled outside this module.
8. **Failed payments.** A failed payment does not cancel the order; the customer can retry until it expires.
9. **Refunds.** One full refund per paid order, processed asynchronously. If the refund fails, it can be requested again.
10. **Customer counters.** `completedOrdersCount` increases on payment and `abandonedOrdersCount` on expiry. Refunds do not change them.
11. **No authentication** (out of scope). The order list can be filtered by email; in production it would be limited to the signed-in customer.

## Implementation status

| Area | Status |
|---|---|
| Monorepo, env validation, health check | ✅ |
| Docker Compose: full stack with hot reload | ✅ |
| Prisma schema, migration, idempotent seed | ✅ |
| NestJS modules, CLS transactions, pg-boss queues, DLQs, cron, worker process | ✅ |
| Catalogue, order list (cursor pagination), order detail | ✅ |
| Pricing engine + unit tests | ✅ |
| Stock / coupon reservation, status compare-and-set helpers | ✅ |
| Web: shop, basket, checkout, orders list, order detail with actions | ✅ (UI wired to the API) |
| Quote (`POST /api/orders/quote`) | ✅ |
| Create order (`POST /api/orders`, with `Idempotency-Key`) | ✅ |
| Expire order: cancel, release stock and coupon, count as abandoned | ✅ |
| Sweeper: one expiry job per overdue order | ✅ |
| Pay (`POST /api/orders/:id/payments`, with `Idempotency-Key`) | ✅ |
| Request refund (`POST /api/orders/:id/refund`, 202) | ✅ |
| Process refund: simulated provider, then refunded and emailed | ✅ |
| Confirmation and refund emails: sent once, retried, dead-lettered with an alert | ✅ |
| CI (GitHub Actions): lint, typecheck, tests, build, migration drift check | ✅ [`ci.yml`](.github/workflows/ci.yml) |
| Integration test harness (Testcontainers, database per test file) | ✅ |
| Integration tests for each flow (quote, order, expiry, payment, emails, refunds) | ✅ |
| End-to-end browser test: order, pay, emails, refund (Playwright, desktop and phone) | ✅ |
| Logs with request and job IDs (text or JSON); security headers; CORS allowlist | ✅ |

Each stub lists its implementation steps in a `TODO` comment.

## Testing approach

- **Unit (Vitest):** the pricing engine covers VAT per country, category vs. whole-order coupons, rounding, rejected coupons and that totals equal the sum of lines. The email templates are checked line by line, including HTML escaping.
- **Integration (Vitest + Testcontainers + supertest), `pnpm --filter api test:e2e`, needs Docker:**
  - One Postgres container per run. Migrations and the seed run once into a template database.
  - Each test file gets its own copy of it, so files run in parallel and always start from the seed data.
  - Tests call the real Nest app (`test/support/test-app.ts`) over HTTP; nothing is mocked.
  - Covered so far: quote pricing and every checkout rejection; placing an order; idempotent replays.
  - Concurrency (`create-order-concurrency.e2e-spec.ts`):
    - bursts of orders racing for the last item and for one coupon;
    - forced interleavings: the test holds a row lock until the request is blocked on it, so the
      request passes its checks and loses the race at the reservation every time;
    - a failure after the expiry job is queued leaves no job behind;
    - orders listing the same products in opposite order never deadlock.
  - Expiry through the real worker (`expiry-worker.e2e-spec.ts`, 2-second payment window): by the
    delayed job, by the sweeper when the job was lost, once however often it runs, and never for a
    paid order.
  - Payments (`pay-order.e2e-spec.ts`): success and failure effects, failure then success, idempotent
    replays (also two at once), 409 after `expires_at`, and a payment racing the expiry job in both
    orders, pausing one side inside its transaction so exactly one wins every time.
  - Emails through the real worker:
    - `notifications.e2e-spec.ts` sends real SMTP to a Mailpit container of its own
      (`test/support/mailpit.ts`): the confirmation arrives with the order's lines and totals, a
      repeated job sends nothing, and the refund email is sent once, apart from the confirmation;
    - `notification-retries.e2e-spec.ts` runs with `EMAIL_FAILURE_RATE=1`: the job retries and the
      paid order is untouched; once retries run out the notification is marked failed and one
      alert is logged, even if the dead-letter job is delivered again.
  - Refunds:
    - `refund-order.e2e-spec.ts`: a paid order goes to `refund_pending` with a refund row for its
      total and one job, also when asked again or by several requests at once; unpaid, failed,
      expired and refunded orders are a 409 and nothing is written; after a failed refund the
      customer can ask again;
    - `refund-worker.e2e-spec.ts`, with the real worker, a fake provider and Mailpit: the full
      refund flow and its email; a repeated job or dead-letter job changes nothing; when retries
      run out the order becomes `refund_failed` with one alert, and asking again refunds it.
- **End-to-end (Playwright), `pnpm --filter web test:e2e`:**
  - One test, [`apps/web/e2e/order-pay-refund.spec.ts`](apps/web/e2e/order-pay-refund.spec.ts), drives the
    whole running stack in Chromium: add a product, review and place the order, pay, check the
    confirmation email in Mailpit, request a refund, watch it go from pending to refunded, and
    check the refund email.
  - It runs twice, at a desktop size and at a phone size (Pixel 7).
  - It needs the stack running with its defaults (`docker compose up`, no failure rates), plus
    the browser, installed once with `pnpm --filter web exec playwright install chromium`. It uses
    the seed data and creates a new order each run, so it can run again on the same database.
    `E2E_BASE_URL` and `MAILPIT_URL` point it elsewhere.
  - On failure, `apps/web/playwright-report/` holds a screenshot and a trace
    (`pnpm --filter web exec playwright show-report`).

## Known limitations

- No authentication or authorisation; anyone who knows an email can see that customer's orders.
- Payment, refund and email providers are simulated.
- The queue shares the main database (see the trade-offs in ARCHITECTURE.md).
- Single currency per customer; no currency conversion. Standard VAT rate only.

## Production readiness

Needed before going live:

- **Security:** authentication, orders scoped to the customer, rate limiting, secrets in a secret manager. Security headers are already set. CORS allows no other origin by default; list the real front-end origins in `CORS_ORIGINS` if they differ from the API's.
- **Payments:** a real provider with signed webhooks as the source of truth for payment and refund status, plus reconciliation jobs.
- **Database:** managed Postgres with HA and point-in-time recovery, PgBouncer, connection budgets for Prisma and pg-boss, `prisma migrate deploy` as a release step, pg-boss retention settings.
- **Operations:** container images for the API and worker; autoscaling the API on traffic and the worker on queue depth; graceful shutdown (already enabled).
- **Observability:** JSON logs (`LOG_FORMAT=json`, already tagged with request and job IDs) shipped to a log store; OpenTelemetry tracing; metrics and alerts (DLQ size, oldest job age, expiry lag, email failure rate).
- **Email:** a real provider behind `EmailSender`, sender domain set up (SPF/DKIM), bounce handling.
- **CI/CD:** lint, type-check, unit and integration tests, migrations, staged rollout.

## AI-assisted development

AI (Claude Code) was used to:

- analyse the brief and pick out missing requirements;
- compare architecture options (Redis + BullMQ vs. pg-boss, Fastify vs. NestJS, Drizzle vs. Prisma);
- check current library APIs against their documentation;
- scaffold the monorepo.

All decisions were reviewed and some were changed. For example, I replaced BullMQ with pg-boss to get transactional job creation, and chose Prisma for familiarity. Representative prompts and conversation excerpts will be added here.
