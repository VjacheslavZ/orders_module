## Summary

**Stack:** NestJS 12 + TypeScript, Prisma 7, PostgreSQL 17 with pg-boss (job queue in Postgres); React 19 + Vite, TanStack Query, Tailwind CSS + shadcn/ui; pnpm monorepo (`apps/api`, `apps/web`, `packages/shared`).

### Run it (8.2)

```bash
docker compose up    # needs only Docker: installs, migrates and seeds on start
```

Shop: http://localhost:5174 · API: http://localhost:3001/api · emails (Mailpit): http://localhost:8025

Screenshots of the shop, checkout, order pages, orders list, confirmation email and phone layout: [docs/screenshots](docs/screenshots)

- **Customers to order as:**
  `alice@example.com` (GB; coupons `FURNITURE20`, `WELCOME10`),
  `bob@example.com` (GB),
  `sean@example.ie` (IE; `TECH15`),
  `aoife@example.ie` (IE; `LOYAL25`).
  Coupons are single-use; `docker compose exec api pnpm db:reset` restores the seed.

## Architecture (8.3)

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -->|REST /api| API[API instances<br/>NestJS, stateless]
  API -->|"one transaction:<br/>state change + job"| PG[(PostgreSQL<br/>data + pg-boss queues)]
  PG -->|"jobs (SKIP LOCKED)"| W[Worker instances<br/>expiry, refunds, emails, cron]
  W -->|refund| PSP[Payment provider]
  W -->|SMTP / API| ESP[Email provider]
```

**Implemented:**
API and worker processes, PostgreSQL with pg-boss (delayed jobs, cron, retries, dead-letter queues), expiry, emails over SMTP

**Simulated:**
Payment (buttons), refund provider, email delivery (Mailpit); failure rates to demonstrate retries

**Needed for production:**
Authentication, a real payment provider with webhooks, a real email provider, load balancer and CDN, managed Postgres with PgBouncer, monitoring

## Key decisions and assumptions (8.4)

- **One codebase, two processes (API and worker).** The API only handles requests and _sends_ jobs. The worker consumes jobs and runs cron schedules. They share the domain modules but are deployed and scaled separately. Background work such as order expiry never depends on a request or an open browser.
- **PostgreSQL is the only stateful component.** pg-boss writes a job in the same transaction as the change that causes it, so no outbox is needed.
- **Modular monolith with one-way dependencies.** The `orders`, `payments` and `notifications` modules own their tables. `payments → orders` is the only dependency between them. Notifications are triggered only through queue jobs, whose contracts live in `packages/shared`.
- **Conditional updates instead of locks** decide every race (pay vs. expire, last item, one coupon) with exactly one winner, across any number of instances.
- **Idempotent API and jobs.** `POST /orders` and `POST /orders/:id/payments` accept an `Idempotency-Key` header. The web app generates one per checkout or payment attempt, so double clicks and network retries are safe. A repeat returns the original result with `Idempotent-Replayed: true`; the same key with a different request is rejected (422). Jobs are delivered at least once and handled idempotently.
- **Frontend.** TanStack Query handles server state and polls the order while its status can still change in the background (expiry, refund). The basket lives in `localStorage` and the server recalculates prices on every quote. The layout is responsive: tables on desktop, cards on mobile.

#### Technology choices

| Choice | Why | Considered instead |
|---|---|---|
| Node.js + TypeScript, React | Required by the brief | – |
| **NestJS** | Modules map onto the domain (catalog, customers, orders, payments, notifications); dependency injection lets tests swap a provider (e.g. a fake refund provider); one codebase starts as the API or the worker | Fastify: less built-in structure for a modular app |
| **PostgreSQL** | Transactions and conditional updates settle races between customers and instances; `SKIP LOCKED` and advisory locks; also hosts the job queue | – |
| **pg-boss** | A job queue inside Postgres: a job is written in the same transaction as the order or payment, so no outbox is needed. Has delayed jobs (expiry), cron (sweeper), retries with backoff and dead-letter queues | Redis + BullMQ: one more stateful component and an outbox ([trade-offs](docs/ARCHITECTURE.md#9-why-pg-boss-instead-of-redis--bullmq)) |
| **Prisma** | Type-safe queries and migrations; pg-boss can join its transactions; I know it best | Drizzle |
| **Zod** in `packages/shared` | One schema validates requests in the API and types the web client | – |
| **TanStack Query**, React Router, Vite | Server state with caching and polling of the order status; fast dev server | – |
| **Tailwind CSS + shadcn/ui** | A responsive layout quickly, since visual design is not a priority | Mantine |
| **Vitest, Testcontainers, Playwright** | Tests run against a real Postgres, the real worker and a real SMTP inbox, nothing mocked; browser tests at desktop and phone sizes | – |
| **Docker Compose, Mailpit** | One command runs the whole stack; emails can be seen in a local inbox | – |

#### Business assumptions

- **Currency and VAT country.** The order is priced in the customer's `orderCurrency`, with the VAT of their `deliveryCountry`.
- **VAT rates.** Standard rates: **GB 20%**, **IE 23%**. The rate is stored on each order.
- **Products without a price** in the customer's currency cannot be ordered by that customer.
- **Shop prices.** Visitors are anonymous until checkout, so the shop asks for the delivery country (GB → GBP, IE → EUR) and shows prices including that country's VAT. The order is always priced for the customer's account: if their country or currency differs, checkout recalculates, says so, and switches the shop to their country.
- **Calculation order.** The discount is applied to the net price, and VAT is calculated on the discounted amount. Rounding is half-up, per line, so lines always add up to the totals.
- **Coupon scope.** A coupon with a category discounts only lines in that category. A coupon with `category: null` discounts every line. A coupon that matches no line is rejected.
- **Coupon use.** One coupon per order. It must belong to the ordering customer and not be expired. Coupons are **single-use**: reserved when the order is created, released if the order expires, and redeemed on payment. A refund does not give the coupon back.
- **Stock.** Checked in the quote, then reserved when the order is created and released when the order expires. A product with `allowSellingWhenOutOfStock` can be reserved beyond its stock, so `inStock` goes negative (units sold to order). Not restocked on refund, because returns are handled outside this module.
- **Failed payments.** A failed payment does not cancel the order; the customer can retry until it expires.
- **Refunds.** One full refund per paid order, processed asynchronously. If the refund fails, it can be requested again.
- **Customer counters.** `completedOrdersCount` increases on payment and `abandonedOrdersCount` on expiry. Refunds do not change them.
- **No authentication** (out of scope). The order list can be filtered by email; in production it would be limited to the signed-in customer.

#### Known limitations

- No authentication: orders are found by email, so anyone who knows a customer's email can see their orders.
- Payment, refund and email providers are simulated.
- Single currency per customer; no currency conversion. Standard VAT rate only.
- An unpaid order holds its stock for up to 10 minutes, and without authentication anyone who knows a customer's email can place orders that hold it. A cancel action, one unpaid order per customer (a partial unique index) and rate limiting would close this.
- The queue shares the main database (see the [trade-offs](docs/ARCHITECTURE.md#9-why-pg-boss-instead-of-redis--bullmq)).

### Automated tests (8.5)

- **Unit** (`pnpm test`): pricing, VAT rounding, email templates.
- **Integration** (`pnpm --filter api test:e2e`, real Postgres in Testcontainers, nothing mocked): every flow, races forced to happen (last item, one coupon, pay vs. expire), expiry and emails through the real worker, idempotent replays.
- **End-to-end** (`pnpm --filter web test:e2e`, Playwright, desktop and phone): order → pay → email → refund; prices per delivery country.
- CI runs lint, type checks, all tests, the build and a migration check on every pull request.

### Production readiness (8.6)

Needed before going live:

- **Security:** authentication, orders scoped to the customer, rate limiting, secrets in a secret manager. Security headers are already set. CORS allows no other origin by default; list the real front-end origins in `CORS_ORIGINS` if they differ from the API's.
- **Payments:** a real provider with signed webhooks as the source of truth for payment and refund status, plus reconciliation jobs.
- **Database:** managed Postgres with HA and point-in-time recovery, PgBouncer, connection budgets for Prisma and pg-boss, `prisma migrate deploy` as a release step, pg-boss retention settings.
- **Operations:** container images for the API and worker; autoscaling the API on traffic and the worker on queue depth; graceful shutdown (already enabled).
- **Observability:** JSON logs (`LOG_FORMAT=json`, already tagged with request and job IDs) shipped to a log store; OpenTelemetry tracing; metrics and alerts (DLQ size, oldest job age, expiry lag, email failure rate).
- **Scaling reads:** the catalogue is read far more often than it changes, so it can be cached (HTTP or CDN cache first, then Redis) and served from read replicas. Stock is never decided from a cache: only the atomic update in the primary database can sell an item.
- **Email:** a real provider behind `EmailSender`, sender domain set up (SPF/DKIM), bounce handling.

## AI-assisted development (8.7)

I built the project with Claude Code.
It analysed, proposed and wrote code;
I set the direction, made the decisions and reviewed each step before it was committed.

**How the work was organised**

- **Planning.** Claude made [docs/PLAN.md](docs/PLAN.md);I changed the order and the rules.
- **Rules that every session reads.** [AGENTS.md](AGENTS.md) holds the workflow
- **Validation.** Automated tests + Claude drove the running app in a browser (Playwright).
- **Review.** In a separate session I questioned the design against the brief (assumptions, edge cases) and brought the conclusions back.

**Examples.** Prompts are quoted.

1. **Choosing the stack: I changed the proposal.**

   > "Based on the technical requirements, make an architecture and a stack of technologies."

   Claude proposed Fastify, Drizzle, Redis + BullMQ with a transactional outbox, and Mantine. I replied:

   > "Instead of Redis and BullMQ we have to use pg-boss. It allows us to keep the system simple and avoid invalidation. Pros and cons? And instead of Mantine use Tailwind CSS + shadcn."
   >
   > "Instead of Fastify we will use NestJS, with modules like orders, payments, notifications. Use Prisma ORM"

2. **Research: a cache was considered and not added.**

   > "Does it make sense to use a cache to fetch and store popular products and their stock?"

   The answer: stock must never be decided from a cache, or two customers can buy the last item; only the atomic update in the database decides. Catalogue data could be cached, but the data set is tiny, an in-process cache differs between instances, and a shared cache means Redis and invalidation again. So there is no cache; TanStack Query caches on the client.

3. **Planning: CI moved to the start.** Claude's first plan put CI in the last phase. I asked: "Phase 1 should also include the CI process: make a file for GitHub Actions" and "All phases should be developed in new branches, add this rule". From phase 1 on, every change reached `main` through a pull request with green checks, and `main` is protected.

4. **Review: edge cases asked as questions.**

   > "If a coupon expires after it is applied but before the order is confirmed, what happens?"

   Claude traced it through the code. Placing the order runs every check again in its transaction. If the coupon expires during the request itself, the conditional reservation fails and the transaction rolls back with `COUPON_EXPIRED`. Once the order is placed, its price is fixed. Similar questions (reusing a coupon held by an unpaid order, stock after a refund) checked the [business assumptions](#business-assumptions) against the code.

5. **Review: stock held by unpaid orders.**

   > "Stock is reserved when the order is created. If the order is never paid, another customer can't buy the item for 10 minutes. How should we handle this?"

   It argued for keeping the reservation: reserving at payment time would move the conflict to after the customer has paid, which means refunding them. It also pointed out that without authentication one person could hold stock with repeated orders, and suggested a cancel action, one unpaid order per customer and rate limiting. I kept the 10-minute reservation and recorded the rest under [Known limitations](#known-limitations).
