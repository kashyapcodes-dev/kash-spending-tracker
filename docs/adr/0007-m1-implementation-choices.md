# ADR-0007: M1 implementation choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M1

## Context

[M1](../specs/M1/SPEC.md) fixes the stack (Postgres, Drizzle, Better Auth, zod contracts, generated OpenAPI and client) but leaves how each piece is wired to implementation time.

## Decision

- **One endpoint registry.** `packages/contract/src/endpoints.ts` lists every endpoint: method, path, minimum role, authz note, and the zod schemas for params, query, body and response. Route handlers (`apps/web/src/server/handler.ts`), the OpenAPI document, the typed client and the authz test matrix are all derived from it. There is no second description of an endpoint to drift.
- **zod 4, and our own OpenAPI builder.** The catalog moved to zod 4 for `z.toJSONSchema`. The OpenAPI 3.1 document is built from the registry in about 100 lines instead of adding `zod-to-openapi`.
- **Typed client without code generation.** `packages/api-client` builds one method per registry entry at runtime and gets its types from the same registry. Nothing generated is committed.
- **Authorization by construction.** `requireBudgetRole` is the only function that produces a `BudgetContext`; service data access takes that context. Child rows are always loaded with `id AND budget_id`. Route files under `apps/web/src/app` may not import Drizzle or `@kash/db` (ESLint). `apps/web/src/server` is the composition root.
- **Default budget on signup** is created in Better Auth's `user.create.after` hook, which runs after the user insert, not inside one database transaction with it ([M1-API-1](../specs/M1/SPEC.md) asked for one). `GET /api/v1/me` creates "My Budget" if a user somehow has none, so a failed hook cannot leave an account unusable. Revisit if Better Auth exposes the transaction to hooks.
- **Auth tables are written by hand** in `packages/db/src/schema/auth.ts` from Better Auth's documented core schema; the CLI generator (`dlx auth@latest`) was not run. Signup, sign-in and password reset are exercised by tests against the real database, which is what proves the columns.
- **Rate limiting stays on.** Better Auth's per-IP limits on sign-in and sign-up are kept. End-to-end tests set `KASH_DISABLE_AUTH_RATE_LIMIT=1` because every test user shares one IP.
- **Migrations are not part of the app bundle.** `@kash/db` exports `runMigrations` only from `@kash/db/migrate`; importing it from the package root made webpack try to bundle the migrations folder. M2 runs migrations from a separate entry at container start.
- **Password reset email.** SMTP is not implemented. The link is logged by the server, and appended to `KASH_MAIL_FILE` when that is set (used by the end-to-end test). The reset page says where to find the link.
- **Tests use a real Postgres** at `localhost:54329` (`docker/compose.dev.yml`, `pnpm db:up`); CI uses a service container on the same port. API tests recreate `kash_test`; end-to-end tests recreate `kash_e2e`.
- **Money display.** `formatMoney` in the web app divides cents by the currency exponent only to show a string. Stored and transmitted values stay integers, and typed input goes through `parseMoney`.

## Alternatives considered

- `zod-to-openapi`: more features than needed, tied to a zod major.
- Generating client source with `openapi-typescript`: two build steps and committed generated files, for types we already have.
- Row-level security as a second guard: forbidden by ADR-0001 as the only guard, and not needed as a first.

## Consequences

Adding an endpoint is one registry entry, one route file, and one row in the authz matrix's `SAMPLES` table; the meta-test fails until the row exists. Tests need Docker (or any Postgres on 54329).
