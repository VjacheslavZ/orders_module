# Development image: toolchain only. The source is bind-mounted by docker-compose.yml
# and dependencies are installed into named volumes by the `setup` service.
FROM node:24-bookworm-slim

# openssl: Prisma schema engine (migrate).
# procps (ps): `nest start --watch` kills the old app's process tree with it on restart;
# without it the old process keeps the port and the new one fails with EADDRINUSE.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates procps \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@11.16.0

# pnpm store inside the node_modules volume: persisted, on the same filesystem (hard links),
# and never inside the bind-mounted repo. Every container must agree on it, or pnpm's
# pre-run dependency check decides node_modules is stale and tries to reinstall.
ENV pnpm_config_store_dir=/app/node_modules/.pnpm-store
# The `setup` service is the only installer. Without this, every container runs its own
# `pnpm install` before its script, and the parallel installs race on the shared volumes.
ENV pnpm_config_verify_deps_before_run=false
# No update banner in the logs.
ENV pnpm_config_update_notifier=false

# tsc --watch (api, worker, shared) watches each file separately by default. On a
# bind mount that watch is lost once an editor or tool replaces the file (write to temp,
# rename), and later saves to that file go unnoticed. Watching the parent directory
# catches every save.
ENV TSC_WATCHFILE=UseFsEventsOnParentDirectory

WORKDIR /app
