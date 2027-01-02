# ADR-0014: Database roles, composite foreign keys, session tokens

- **Status:** Accepted
- **Date:** 2026-11-16
- **Milestone:** M9

## Context

Authorization lives in `packages/core`, which the audit found sound. Two things sit behind it that it cannot cover: the database role the app connects as (one superuser-like account used to run migrations and queries), and foreign keys that only reference an `id`, so a bug could relate a row in budget A to a row in budget B. Better Auth also needs a stated position on how it stores session tokens.

## Decision

- **Three roles** (created by `docker/initdb/01-roles.sh` on first start):
  - `kash_migrator` owns the schema and runs migrations (`DATABASE_MIGRATION_URL`).
  - `kash_app` runs the app: `SELECT, INSERT, UPDATE, DELETE` on tables and `USAGE` on sequences; no `CREATE`, no `TRUNCATE`, no `ALTER`, not a superuser.
  - `kash_jobs` is used by pg-boss (`DATABASE_JOBS_URL`) and owns only the `pgboss` schema.
- With `DATABASE_MIGRATION_URL` unset, migrations run as `DATABASE_URL` and the CLI warns. Existing installs keep working and are told how to move. `DATABASE_JOBS_URL` falls back to the migration URL, then to `DATABASE_URL`.
- Migration `0005` grants `kash_app` its rights when that role exists, and sets default privileges so later tables get the same grants. When the role does not exist (managed databases) it prints a notice and skips; `docs/self-hosting.md` lists the SQL to run by hand.
- **Composite foreign keys.** `(budget_id, id)` is unique on `categories`, `transactions`, `bank_accounts`, `import_batches` and `ai_conversations`. Every reference to them from another budget-scoped table becomes `(budget_id, x_id)`. Where the old rule was `SET NULL` it becomes `SET NULL (x_id)` (Postgres 15+), so deleting a parent clears only the reference and the child keeps its `budget_id`. Drizzle cannot express the column list, so these live in the hand-written part of `0005`. A pre-flight check refuses to migrate if any row already crosses budgets and names the table. `packages/db/src/security.test.ts` (M9-D-1) proves each reference at the database.
- **Session tokens.** Better Auth 1.7 stores the session token in `session.token` as the raw 32-character value that is also the signed cookie's payload, and offers no supported hook to store a digest instead. Hashing would mean wrapping the adapter's session lookup, a fork of a security-critical path we would then own. Decision: accept and document, with these compensating controls: `kash_app` is the only role that reads sessions at runtime, dumps are `600` in a `700` directory and documented as needing encryption, sessions are revoked on password reset, password change and "sign out everywhere", and personal access tokens (our own) are stored as SHA-256 only. Revisit if Better Auth adds hashed session storage.
- Personal access tokens: unique name per user among live tokens (partial unique index), at most 20 active, `expires_at > created_at` enforced by a check constraint.

## Alternatives considered

- Row-level security: rejected by ADR-0001 as the only guard, and it does not stop cross-budget references that a service writes itself.
- Triggers that verify budget equality: work, but composite keys express the invariant directly and the planner uses them.
- One role with a restricted `search_path`: no help against DDL or `TRUNCATE`.

## Consequences

- A service bug that mixes budgets now fails at the database instead of silently storing a bad row.
- A compromised app process cannot drop tables, truncate, or change roles.
- Operators of existing installs see a warning until they add `DATABASE_MIGRATION_URL`. The init script runs only on an empty volume, so upgrading installs create the roles by hand (documented).
- The test suite runs as `kash_app`, so any new query needing more rights fails in CI.
