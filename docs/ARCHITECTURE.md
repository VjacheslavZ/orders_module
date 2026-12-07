# Architecture

This document describes the proposed production architecture of the Orders module, how the local setup maps onto it, and the main design decisions. For setup instructions see the [README](../README.md).

## 1. Overview

The system is one TypeScript codebase deployed as **three runtime components**:

| Component | Entry point | Scales by | Responsibility |
|---|---|---|---|
| **Web app** | `apps/web` (static SPA) | CDN | Catalogue, basket, checkout, order list and detail, payment and refund actions |
| **API** | `apps/api/src/main.ts` | HTTP traffic | Validates requests and changes state in short database transactions. Enqueues background jobs in the same transaction |
| **Worker** | `apps/api/src/worker.ts` | Queue depth | Consumes jobs: order expiry, refunds, emails. Runs cron schedules |

**PostgreSQL** is the only stateful component. It stores the business data and, through **pg-boss**, the job queue (`pgboss` schema).

## 2. Production architecture

```mermaid
flowchart LR
  U[Browser<br/>React SPA] -->|static assets| CDN[CDN]
  U -->|"REST /api (HTTPS)"| LB[Load balancer]
  LB --> API1[API instance 1]
  LB --> API2[API instance N]

  API1 & API2 -->|"1 transaction:<br/>state change + job"| PG[(PostgreSQL<br/>app tables + pgboss schema)]

  subgraph Workers [Worker instances]
    EXP[order.expire<br/>+ cron sweep]
    REF[refund.process]
    MAIL[notification.*]
  end

  PG <-->|"fetch (SKIP LOCKED) / complete"| EXP & REF & MAIL
  REF -->|refund API| PSP[Payment provider]
  MAIL -->|SMTP / API| ESP[Email provider]
  MAIL -.->|retries exhausted| DLQ[(Dead-letter queues<br/>+ alert)]
  PSP -.->|signed webhooks| LB
```

### Communication and data flows

- **Browser → API:** synchronous REST. Mutating requests carry an `Idempotency-Key` header, so a retry or double click cannot create two orders or two payments.
- **API → PostgreSQL:** each command is one interactive Prisma transaction. If it creates a job, `boss.send(..., { db: fromPrisma(tx) })` writes the job row in the same transaction. This is the core consistency guarantee: **a job exists if and only if the state change that caused it was committed.**
- **Worker ↔ PostgreSQL:** pg-boss workers poll their queues with `SELECT … FOR UPDATE SKIP LOCKED`. Any number of worker instances can run, and each job goes to one worker at a time.
- **Worker → external services:** email and payment-provider calls happen **outside** database transactions and are retried by pg-boss with exponential backoff.

## 3. Local vs production

| Component | Local (this repo) | Production |
|---|---|---|
| API and worker | ✅ Two Node processes; two containers in Docker Compose (watch mode) | Same images, deployed and scaled separately |
| PostgreSQL + pg-boss | ✅ Docker Compose (`postgres:17`) | Managed Postgres (HA, PITR backups), PgBouncer |
| Order expiry | ✅ pg-boss delayed job + cron sweeper | Same |
| Payment provider | 🟡 **Simulated**: "Pay (success / failure)" buttons | Real provider (e.g. Stripe), with confirmation through signed webhooks |
| Refund provider | 🟡 **Simulated** in the refund worker (`REFUND_FAILURE_RATE`) | Provider refund API + webhook |
| Email | 🟡 **Simulated**: SMTP to Mailpit (`localhost:8025`), `EMAIL_FAILURE_RATE` | SES / SendGrid / Postmark behind the same `EmailSender` port |
| Authentication | ❌ Out of scope (customer identified by email) | Customer sessions / OIDC; orders scoped to the signed-in customer |
| Observability | 🟡 Logs tagged with request and job IDs (text, or JSON with `LOG_FORMAT=json`), `/api/health` | JSON logs shipped to a log store, metrics (queue depth, DLQ size, job latency), tracing, alerts |
| Web app | ✅ Vite dev server, proxies `/api` to the API | Static build on a CDN; `/api` routed by the load balancer |
| Load balancer, CDN, secrets, CI/CD | ❌ Not needed locally | Required (see README, *Production readiness*) |

## 4. Backend modules

```mermaid
flowchart LR
  Payments --> Orders
  Payments --> Customers
  Orders --> Catalog
  Orders --> Customers
  Notifications -->|read order for email| Orders
  Orders -.->|job| Q[(pg-boss)]
  Payments -.->|job| Q
  Q -.->|order.expire| Orders
  Q -.->|refund.process| Payments
  Q -.->|notification.*| Notifications
```

| Module | Owns (tables) | HTTP | Consumes jobs |
|---|---|---|---|
| `catalog` *(existing)* | `products` | `GET /api/products?country=` (prices incl. that country's VAT) | – |
| `customers` *(existing)* | `customers`, `customer_coupons` | – | – |
| `orders` | `orders`, `order_items` | `POST /api/orders/quote`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id` | `order.expire`, `order.expire-sweep` |
| `payments` | `payment_attempts`, `refunds` | `POST /api/orders/:id/payments`, `POST /api/orders/:id/refund` | `refund.process` |
| `notifications` | `notifications` | – | `notification.order-confirmed`, `notification.refund-completed` |

Rules:

- Dependencies point one way: `payments → orders`. Orders never imports Payments; Payments changes order status only through `OrdersService`'s public methods.
- No module calls `notifications` directly. Producers send a job whose name and payload are defined in `packages/shared/src/jobs.ts`.
- Job consumers (`*.processor.ts`) are registered only through `*.worker.module.ts`, so the API process never consumes jobs.
- Cross-module transactions use `@nestjs-cls/transactional`. `@Transactional()` opens one Prisma transaction, and every service reached from that method uses it via `txHost.tx`.

## 5. Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: order created
  pending --> failed: payment attempt failed
  failed --> pending: (retry allowed)
  pending --> paid: payment succeeded
  failed --> paid: payment succeeded
  pending --> expired: 10 min unpaid
  failed --> expired: 10 min unpaid
  paid --> refund_pending: refund requested
  refund_pending --> refunded: provider confirmed
  refund_pending --> refund_failed: retries exhausted
  refund_failed --> refund_pending: requested again
```

These are payment statuses. The order status is derived alongside each one: `awaiting_payment` → `confirmed` (paid) → `refunded`, or `cancelled` (expired).

**Every status change is a compare-and-set:**

```ts
UPDATE orders SET payment_status = 'paid', status = 'confirmed', paid_at = now()
WHERE id = $1 AND payment_status IN ('pending','failed') AND expires_at > now()
```

When a payment and the expiry job race, exactly one `UPDATE` matches and the other gets `count = 0`, which becomes HTTP 409 or a no-op job. No row locks or read-then-write are needed. See `OrdersService.transition`.

## 6. Key flows

### Create order (`POST /api/orders`)

One transaction (`OrdersService.create`); any failure rolls back all of it, the job included:

0. With an `Idempotency-Key`: lock the key (`pg_advisory_xact_lock`, held until commit) and look
   for an order created with it. If there is one and the request asks for the same order (same
   email, products, quantities and coupon, compared with what the order stores), return it
   as it is now, with `Idempotent-Replayed: true`. A different request with the same key is 422
   `IDEMPOTENCY_KEY_REUSED`. The lock makes a concurrent duplicate wait for the first request
   and then replay its order; the unique index on `orders.idempotency_key` is the backstop.
   A key whose attempt failed left nothing behind, so it can be used again.
1. The same checks and pricing as the quote (`priceBasket`): the customer by email, each product
   with a price in the customer's currency and enough stock, the coupon, then the pure `priceOrder()`
   (discount, then VAT, rounded half-up per line). These reject with 422, or 409 for stock and
   coupons held by unpaid orders.
2. Reserve stock with an atomic conditional decrement, products in id order so two orders cannot
   deadlock: `WHERE in_stock >= qty OR allow_selling_when_out_of_stock`. A miss means another order
   took the stock since step 1: 409 `OUT_OF_STOCK`.
3. Insert the order and its items as price snapshots, with `expires_at = now + PAYMENT_WINDOW_SECONDS`.
4. Reserve the coupon: `WHERE reserved_by_order_id IS NULL AND redeemed_by_order_id IS NULL`. A miss
   returns 409 `COUPON_IN_USE` (or 422 if it was redeemed meanwhile).
5. `send('order.expire', { orderId }, { startAfter: expiresAt, singletonKey: orderId })`. The key
   does not deduplicate on a standard queue; it lets the sweeper find this job (see Expiry).

### Payment (`POST /api/orders/:id/payments`)

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant DB as PostgreSQL
  participant W as Worker
  participant M as Email provider
  B->>A: POST /payments {outcome: success}
  A->>DB: BEGIN
  A->>DB: insert payment_attempt
  A->>DB: CAS pending|failed -> paid (expires_at > now)
  A->>DB: completed_orders_count++, redeem coupon
  A->>DB: insert job notification.order-confirmed
  A->>DB: COMMIT
  A-->>B: 200 order (paid)
  Note over A,B: Payment is complete, no email in the request path
  W->>DB: fetch job (SKIP LOCKED)
  W->>M: send confirmation email
  alt delivery fails
    W->>DB: job retried with exponential backoff (up to 8 retries, then DLQ)
  else delivered
    W->>DB: notifications.status = sent, complete job
  end
```

### Expiry (no dependency on the browser)

- **Primary:** a delayed `order.expire` job is created atomically with the order and runs about 10 minutes later.
- **Safety net:** the `order.expire-sweep` cron job runs every minute. It expires nothing itself: for each overdue unpaid order it `upsert`s the `order.expire` job keyed by the order id. A job still queued (late, or waiting to retry) is moved to run now; a lost or finally failed one is replaced. So every order expires in its own job with its own retries, one failing order cannot hold up the rest, and an order never has more than one queued job however often the sweeper runs.
- **Guard:** the payment CAS also checks `expires_at > now()`. A payment that arrives after the deadline is rejected even if the worker is down.
- **Effects:** in one transaction (`OrdersService.expire`), a CAS `pending|failed -> expired` (order status `cancelled`) that only matches once `expires_at <= now`; only if it matched, release the reserved stock (products in id order, as when ordering) and the coupon, and increment `abandoned_orders_count`. The CAS makes this idempotent: a repeat, or the job and the sweeper together, release nothing twice.

### Refund (`POST /api/orders/:id/refund`)

1. The API runs CAS `paid|refund_failed → refund_pending`, creates the `refunds` row (or resets it after a failed refund) and enqueues `refund.process` in one transaction, then returns 202. Asking again while the refund is pending returns 202 and queues nothing, so a double click or concurrent requests start one refund. A never-paid order is 409 `ORDER_NOT_PAID`; a refunded one is 409 `ORDER_ALREADY_REFUNDED`.
2. The worker skips the job unless the order is still `refund_pending`, then calls the (simulated) provider outside any transaction. The refund id is the provider's idempotency key, so a retry or a repeated job cannot refund twice.
3. It then runs CAS `refund_pending → refunded`, marks the refund succeeded with the provider's reference and enqueues `notification.refund-completed`, in one transaction.
4. If the provider fails, the reason is saved on the refund and pg-boss retries. Once retries are exhausted, the `refund.process.dlq` handler sets the order to `refund_failed` and the refund to `failed` (CAS from `refund_pending`, so once) and logs an `ALERT`. The customer can then request the refund again, which starts over from step 1.

## 7. Reliability and failure handling

| Failure | Effect | Handling |
|---|---|---|
| API crashes mid-request | Transaction rolls back | Nothing is half-written; the client retries with the same `Idempotency-Key` |
| Worker crashes mid-job | Job stays `active` until its lease expires | pg-boss retries it. Handlers are idempotent (CAS updates, `notifications` unique on order id + type) |
| Email provider down | Payment unaffected | Retries with exponential backoff, capped at 10 min between attempts. After 8 retries the job goes to `notification.order-confirmed.dlq`, whose handler marks the notification `failed` and logs an `ALERT` error, once per email |
| Worker crashes after sending an email, before marking it sent | The retry sends it again | Accepted: an email provider cannot join our transaction. Each job first claims the `notifications` row and skips if it is already `sent`, so repeats and retries after success send nothing |
| Delayed expiry job missing | Order stays pending | Cron sweeper expires it within one minute; the payment CAS rejects late payments |
| Concurrent orders for the last item | Both try to decrement stock | Conditional `UPDATE`; one succeeds, the other gets 409 |
| Same coupon on two orders | Both try to reserve | Conditional `UPDATE`; one succeeds |
| Pay and expire at the same moment | Both try to change status | CAS; exactly one wins |
| Rolling deploy / restart | Workers stop | `enableShutdownHooks` → `boss.stop({ graceful: true })` lets active jobs finish |

Delivery is **at-least-once** everywhere. Exactly-once *effects* come from idempotent handlers, not from the queue.

## 8. Data model (summary)

Full schema: [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma).

- `customers`, `customer_coupons`: the brief's `discountCoupons[]` became a table so a coupon can be reserved and redeemed atomically.
- `products`: the brief's `priceList { gbpMinor?, eurMinor? }` became two nullable columns.
- `orders`: snapshots of the customer email, country, currency, VAT rate, coupon and totals. Indexed on `(payment_status, expires_at)` for the sweeper.
- `order_items`: price snapshot per line (unit price, net, discount, VAT, total).
- `payment_attempts`, `refunds` (one per order), `notifications` (unique on order id + type).

All money values are integers in minor units.

Ids, product ids included, are UUIDs in native `uuid` columns. New rows get time-ordered UUID v7, which index well. Ids in URLs, cursors and request bodies (`items[].productId`) are validated as UUIDs (400) before any query runs.

## 9. Why pg-boss instead of Redis + BullMQ

**Chosen:** pg-boss, because jobs are created in the same transaction as the business change.

- **No dual-write gap.** There is no "committed but never enqueued" case, so we need no outbox table or relay process.
- **One stateful component** to back up, monitor and make highly available.
- **Everything the module needs is built in:** delayed jobs (`startAfter`), cron (`schedule`), retries with backoff, dead-letter queues, and `singletonKey` deduplication on the `singleton`/`stately` queue policies.
- **Simpler tests:** integration tests need only a Postgres container.

**Trade-offs accepted:**

- Queue traffic shares the primary database. Fine at this scale; job tables need retention settings.
- Workers poll, so pickup takes up to a few seconds. Irrelevant for emails or a 10-minute expiry.
- The queue cannot scale separately from the database.

**Exit path:** if job volume or fan-out to other services grows, move to a dedicated broker (SQS / RabbitMQ / Kafka) and reintroduce a transactional outbox.
