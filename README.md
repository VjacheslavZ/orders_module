# Orders module

An Orders module for a small e-commerce system: customers browse products, create orders with an optional discount coupon, pay (simulated), get a confirmation email, and can request a full refund. Unpaid orders expire automatically after 10 minutes.

- **Backend:** NestJS 12 + TypeScript, Prisma 7, PostgreSQL 17, pg-boss (job queue in Postgres)
- **Frontend:** React 19 + Vite, TanStack Query, React Router, Tailwind CSS v4 + shadcn/ui
- **Monorepo:** pnpm workspaces: `apps/api`, `apps/web`, `packages/shared`

Architecture details, diagrams and flows: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

> **Status:** every flow in the brief works end to end: an order with a coupon and VAT, simulated payment, expiry after 10 minutes, the confirmation email with retries, and a full refund. See [Implementation status](#implementation-status).

## Screenshots

| Shop | Checkout: a category coupon and VAT |
|---|---|
| ![Shop](docs/screenshots/shop.png) | ![Checkout](docs/screenshots/checkout.png) |
| **Order awaiting payment, with the time left** | **Paid after a failed attempt** |
| ![Order awaiting payment](docs/screenshots/order-awaiting-payment.png) | ![Paid order](docs/screenshots/order-paid.png) |
| **Orders list** | **Confirmation email (Mailpit)** |
| ![Orders list](docs/screenshots/orders.png) | ![Confirmation email](docs/screenshots/confirmation-email.png) |
| **Phone: the order after its refund** | |
| ![Refunded order on a phone](docs/screenshots/phone-order-refunded.png) | |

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
   **Shop prices.** Visitors are anonymous until checkout, so the shop asks for the delivery country (GB → GBP, IE → EUR) and shows prices **including** that country's VAT. The order is always priced for the customer's account: if their country or currency differs, checkout simply recalculates, says so, and switches the shop to their country.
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

## Testing approach

- **Unit (Vitest):** the pricing engine covers VAT per country, category vs. whole-order coupons, rounding, rejected coupons and that totals equal the sum of lines. The email templates are checked line by line, including HTML escaping.
- **Integration (Vitest + Testcontainers + supertest), `pnpm --filter api test:e2e`, needs Docker:**
  - One Postgres container per run. Migrations and the seed run once into a template database.
  - Each test file gets its own copy of it, so files run in parallel and always start from the seed data.
  - Tests call the real Nest app (`test/support/test-app.ts`) over HTTP; nothing is mocked.
  - Covered: quote pricing and every checkout rejection; placing an order; idempotent replays.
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
  - [`apps/web/e2e/order-pay-refund.spec.ts`](apps/web/e2e/order-pay-refund.spec.ts) drives the
    whole running stack in Chromium: add a product, review and place the order, pay, check the
    confirmation email in Mailpit, request a refund, watch it go from pending to refunded, and
    check the refund email.
  - [`apps/web/e2e/delivery-country.spec.ts`](apps/web/e2e/delivery-country.spec.ts): the shop
    shows VAT-inclusive prices for the chosen delivery country, and checkout reprices the basket
    for a customer from the other country and says so.
  - Each test runs twice, at a desktop size and at a phone size (Pixel 7).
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
- An unpaid order holds its stock for up to 10 minutes, and without authentication anyone who knows a customer's email can place orders that hold it. A cancel action, one unpaid order per customer (a partial unique index) and rate limiting would close this.

## Production readiness

Needed before going live:

- **Security:** authentication, orders scoped to the customer, rate limiting, secrets in a secret manager. Security headers are already set. CORS allows no other origin by default; list the real front-end origins in `CORS_ORIGINS` if they differ from the API's.
- **Payments:** a real provider with signed webhooks as the source of truth for payment and refund status, plus reconciliation jobs.
- **Database:** managed Postgres with HA and point-in-time recovery, PgBouncer, connection budgets for Prisma and pg-boss, `prisma migrate deploy` as a release step, pg-boss retention settings.
- **Operations:** container images for the API and worker; autoscaling the API on traffic and the worker on queue depth; graceful shutdown (already enabled).
- **Observability:** JSON logs (`LOG_FORMAT=json`, already tagged with request and job IDs) shipped to a log store; OpenTelemetry tracing; metrics and alerts (DLQ size, oldest job age, expiry lag, email failure rate).
- **Scaling reads:** the catalogue is read far more often than it changes, so it can be cached (HTTP or CDN cache first, then Redis) and served from read replicas. Stock is never decided from a cache: only the atomic update in the primary database can sell an item.
- **Email:** a real provider behind `EmailSender`, sender domain set up (SPF/DKIM), bounce handling.
- **CI/CD:** lint, type-check, unit and integration tests, migrations, staged rollout.

## AI-assisted development

I built the project with Claude Code. It analysed, proposed and wrote code; I set the direction, made the decisions and reviewed each step before it was committed.

**How the work was organised**

- **Planning.** Claude analysed the brief, listed the open questions and drafted the phases in [docs/PLAN.md](docs/PLAN.md); I changed the order and the rules.
- **Rules that every session reads.** [AGENTS.md](AGENTS.md) holds the workflow: a branch per phase, one commit per step with its tests, and lint, type checks and tests before each commit. [apps/api/AGENTS.md](apps/api/AGENTS.md) holds the backend rules: transactions, compare-and-set status changes, error types and logging.
- **Implementation.** One step per prompt, e.g. "pr merged. lets start phase 5 in new branch, implement 5.1", then "commit and start 5.2". Each phase became a pull request that CI had to pass before I merged it.
- **Research.** Library APIs were checked against current documentation (Context7) rather than the model's memory, e.g. pg-boss's transactional `send` and NestJS 12's built-in security headers.
- **Validation.** Besides the automated tests, Claude drove the running app in a browser (Playwright) after UI changes, at desktop and phone sizes. For important safeguards it removed the guarding code and checked that a test then failed.
- **Review.** In a separate session I questioned the design against the brief (assumptions, edge cases) and brought the conclusions back.

**Examples.** Prompts are quoted with typos fixed; the ones marked *(translated)* were written in Russian.

1. **Choosing the stack: I changed the proposal.**
   > "Based on the technical requirements, make an architecture and a stack of technologies."

   Claude proposed Fastify, Drizzle, Redis + BullMQ with a transactional outbox, and Mantine. I replied:
   > "Instead of Redis and BullMQ we have to use pg-boss. It allows us to keep the system simple and avoid invalidation. Pros and cons? And instead of Mantine use Tailwind CSS + shadcn."
   >
   > "Instead of Fastify we will use NestJS, with modules like orders, payments, notifications. Use Prisma ORM, I know it better than Drizzle."

   It weighed pg-boss's gains (jobs commit in the same transaction as the order, so no outbox is needed; Postgres is the only stateful component) against its costs (load on the main database, polling delay, no separate scaling). Those trade-offs and the upgrade path are now in [ARCHITECTURE.md §9](docs/ARCHITECTURE.md#9-why-pg-boss-instead-of-redis--bullmq).

2. **Research: a cache was considered and not added.**
   > "Does it make sense to use a cache to fetch and store popular products and their stock?" *(translated)*

   The answer: stock must never be decided from a cache, or two customers can buy the last item; only the atomic update in the database decides. Catalogue data could be cached, but the data set is tiny, an in-process cache differs between instances, and a shared cache means Redis and invalidation again. So there is no cache; TanStack Query caches on the client, and the path for scale is under [Production readiness](#production-readiness).

3. **Planning: CI moved to the start.** Claude's first plan put CI in the last phase. I asked: "Phase 1 should also include the CI process: make a file for GitHub Actions" and "All phases should be developed in new branches, add this rule". From phase 1 on, every change reached `main` through a pull request with green checks, and `main` is protected.

4. **Implementation: changing ID types without losing data.**
   > "The customers table's id column should be uuid, not text."

   Instead of Prisma's generated migration, which would have dropped and recreated the columns, Claude wrote the migration by hand: existing UUIDs are kept and other values are mapped to fixed UUIDs, so references still match. It rehearsed the migration on a copy of my local database containing a full order, then checked for schema drift. Testing the live API afterwards showed that a malformed ID in the URL now caused a 500, so it added validation that returns a 400 naming the field.

5. **Review: edge cases asked as questions.**
   > "If a coupon expires after it is applied but before the order is confirmed, what happens?"

   Claude traced it through the code. Placing the order runs every check again in its transaction. If the coupon expires during the request itself, the conditional reservation fails and the transaction rolls back with `COUPON_EXPIRED`. Once the order is placed, its price is fixed. Similar questions (reusing a coupon held by an unpaid order, stock after a refund) checked the [business assumptions](#business-assumptions) against the code.

6. **Review: stock held by unpaid orders.**
   > "Stock is reserved when the order is created. If the order is never paid, another customer can't buy the item for 10 minutes. How should we handle this?" *(translated)*

   It argued for keeping the reservation: reserving at payment time would move the conflict to after the customer has paid, which means refunding them. It also pointed out that without authentication one person could hold stock with repeated orders, and suggested a cancel action, one unpaid order per customer and rate limiting. I kept the 10-minute reservation and recorded the rest under [Known limitations](#known-limitations).

7. **Review: Claude disagreed with me.**
   > "Do we need checks like CORS? By the brief this looks like a microservice that talks to another one in a private network." *(translated)*

   It disagreed: in our architecture the shop calls the API from the customer's browser, so the API is public, and CORS is a browser rule that relaxes the same-origin policy rather than something that protects the server. So the API allows no other origin by default, allows the ones listed in `CORS_ORIGINS`, and rate limiting and authentication are listed for production.

8. **Correcting issues: a bug found by checking the tests.** While adding request IDs to the logs, Claude removed the line that tags the per-request log line, and no test failed. The test it then wrote for CORS preflight requests showed that preflights got no request ID and no log line, because CORS answered them before the logging middleware ran. The middleware order was fixed and the test kept.
