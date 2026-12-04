# AGENTS.md

Orders module monorepo: `apps/api` (NestJS API + worker), `apps/web` (React SPA), `packages/shared` (contracts).
Backend rules: [apps/api/AGENTS.md](apps/api/AGENTS.md). Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Workflow

Work follows the phases and steps in [docs/PLAN.md](docs/PLAN.md).

- Each phase is developed in its own branch, created from an up-to-date `main`: `phase-<n>-<short-name>`
  (e.g. `phase-2-create-order`). Never commit directly to `main`.
- One commit per step, with its tests; tick the step in `docs/PLAN.md` in the same commit.
- When the phase is complete, push the branch and open a pull request into `main`. Merge only when CI is green.
- Before committing, run `pnpm lint`, `pnpm typecheck` and `pnpm test`.
