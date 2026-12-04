#!/bin/sh
# One-shot step before the app containers start (docker-compose `setup` service).
# Every command is idempotent, so it runs on every `docker compose up`.
set -eu

pnpm install --frozen-lockfile
pnpm --filter @orders/shared build
pnpm --filter api db:generate
pnpm --filter api db:deploy
# Seed only an empty database, so restarts keep stock and counters changed by orders.
SEED_ONLY_IF_EMPTY=true pnpm --filter api db:seed
