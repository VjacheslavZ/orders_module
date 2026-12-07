# Development plan

Small, ordered steps. Each step ends as one commit with its own tests. `[x]` = done.

Order matters: Phase 1 comes first so every flow ships with integration tests. Phase 4 needs Phase 3, because a payment must be checked against expiry. Phases 5 and 6 need Phase 4.

## Workflow

- **Each phase is developed in its own branch**, created from an up-to-date `main`: `phase-<n>-<short-name>`, e.g. `phase-2-create-order`.
- Each step is one commit on that branch. Tick the step in this file in the same commit.
- When the phase is complete, push the branch and open a pull request into `main`. Merge it only when CI is green.
- Nothing is committed directly to `main`. Phase 0 and step 1.1 were committed to `main` before this rule was introduced.

## Phase 0: Foundation

- [x] **0.1** Create the GitHub repo, `.gitignore` for the PDFs, and the initial commit
- [x] **0.2** Choose the architecture and tech stack (NestJS, Prisma, pg-boss, React + Tailwind + shadcn)
- [x] **0.3** Set up the monorepo: pnpm workspaces, Docker Compose (Postgres, Mailpit), ports 5434/3001/5174
- [x] **0.4** Write `packages/shared`: enums, Zod schemas, response types, job names and payloads
- [x] **0.5** Write the Prisma schema, the first migration, seed JSON files and an idempotent seed script
- [x] **0.6** Set up the API's infrastructure: environment validation, Prisma, transactions, the pg-boss queue service, health check, and the API and worker entry points
- [x] **0.7** Catalog and customers modules: read products, reserve and release stock, reserve/release/redeem coupons safely under concurrency
- [x] **0.8** Pricing engine with unit tests
- [x] **0.9** Order list and detail endpoints, the response mapper, and the status-change helper (`OrdersService.transition`)
- [x] **0.10** Web pages, all calling the API: shop, basket, checkout, orders list, order detail
- [x] **0.11** `README.md` and `docs/ARCHITECTURE.md`
- [x] **0.12** Docker Compose dev environment: `docker compose up` runs the whole stack with hot reload
- [x] **0.13** Commit the scaffold

## Phase 1: Test infrastructure and CI

- [x] **1.1** CI on GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)), on every push to `main` and every pull request:
  - `check` job: lint, typecheck, unit tests, production build, `docker-compose.yml` validation;
  - `integration` job: apply migrations to an empty Postgres, fail if `schema.prisma` has changes without a migration, seed, run the integration tests.

  Done when the first run on GitHub is green.
- [x] **1.2** Integration test setup with Testcontainers: a Postgres container, migrate and seed, then a Nest test app built on the real modules
- [x] **1.3** A smoke test that runs `GET /products` and `GET /orders` against the container
- [x] **1.4** Domain error classes, plus one exception filter that maps them to HTTP 404/409/422, so error responses have one stable shape

## Phase 2: Create order

- [x] **2.1** `OrdersService.quote` with no writes: look up the customer, check each product has a price in their currency, validate the coupon (owner, expiry, category match), then call `priceOrder`
- [x] **2.2** Quote tests: VAT for GB and IE, unknown customer, product without a price in that currency, expired coupon, coupon that matches no line
- [x] **2.3** `OrdersService.create` in one transaction: insert the order and its items, reserve stock, reserve the coupon, and queue the `order.expire` job
- [x] **2.4** Idempotency for `POST /orders`: replaying the same key returns the existing order; the same key with a different body returns 422
- [x] **2.5** Concurrency tests: two orders racing for the last item, the same coupon on two orders, and that a rollback leaves no job behind
- [x] **2.6** Check the checkout flow by hand in the web app

## Phase 3: Expiry

- [x] **3.1** `OrdersService.expire`: change the status to expired/cancelled (only if still unpaid), release the stock and the coupon, and increase `abandonedOrdersCount`
- [x] **3.2** The every-minute sweeper finds overdue orders and expires each one, one job per order
- [x] **3.3** Tests: expiry via the delayed job (with a short payment window), expiry via the sweeper, and expiring the same order twice
- [x] **3.4** Web: the countdown runs out, then polling shows the order as cancelled

## Phase 4: Payments

- [x] **4.1** `PaymentsService.pay` in one transaction. It records the payment attempt with an idempotency key.
  - On success: mark the order paid (only while not expired), redeem the coupon, increase `completedOrdersCount`, and queue the confirmation email.
  - On failure: mark the payment failed.
- [x] **4.2** Tests:
  - a failed payment followed by a successful one
  - replaying a payment with the same key
  - a payment after `expires_at` returns 409
  - a payment racing the expiry job, where exactly one wins
- [x] **4.3** Web: show the pay success and failure results, and a clear message on 409

## Phase 5: Notifications

- [x] **5.1** Email templates for order confirmation and refund completed: lines, discount, VAT and total
- [x] **5.2** `NotificationsService.sendOrderConfirmation`:
  - claim the `notifications` row for the order, and skip if it is already sent;
  - send the email outside any transaction, then mark it sent;
  - throw on failure so the job is retried.
- [x] **5.3** `NotificationsService.sendRefundCompleted`, built the same way
- [x] **5.4** Dead-letter handler: mark the notification failed and log an alert
- [x] **5.5** Tests:
  - with `EMAIL_FAILURE_RATE=1`, the job retries and the order status does not change;
  - processing the job twice sends one email;
  - the email shows up in Mailpit.

## Phase 6: Refunds

- [x] **6.1** `PaymentsService.requestRefund`: if the order is paid or the last refund failed, set `refund_pending`, create or update the refund row, queue `refund.process`, and return 202
- [x] **6.2** `PaymentsService.processRefund`: call the simulated provider outside any transaction, then mark the order refunded and queue the refund email
- [x] **6.3** Refund dead-letter handler: mark it `refund_failed` so the customer can ask again
- [x] **6.4** Tests: the full refund flow, a refund of an unpaid order returns 409, and requesting the refund again after a failure
- [x] **6.5** Web: the refund button, then the pending state, then refunded or failed

## Phase 7: Frontend polish

- [x] **7.1** Loading, empty and error states, and toast messages for every error code
- [x] **7.2** Check the layout on a phone screen: the orders list as cards, the checkout, the order detail
- [x] **7.3** One Playwright end-to-end test: order, pay, email arrives in Mailpit, refund

## Phase 8: Hardening and delivery

- [x] **8.1** Logs with request IDs and job IDs; CORS and Helmet security headers
- [x] **8.2** README: update the implementation status table, add the AI usage examples (prompts and the decisions that were changed), add screenshots
- [x] **8.3** Final pass: run `pnpm db:reset` and the full manual walkthrough, review against the brief's checklist, tag the release

## Phase 9: Follow-ups

- [x] **9.1** Shop prices for a delivery country: a "Delivery country: GB / IE" selector instead of the currency one, prices including that country's VAT in the shop and the basket, and checkout repricing the basket for a customer from the other country
- [x] **9.2** Submission: a short summary at the top of the README that follows the brief's deliverables (8.1–8.7) and maps each requirement to its implementation; new screenshots of the current app
