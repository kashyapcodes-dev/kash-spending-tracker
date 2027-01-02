# ADR-0008: M2 packaging choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M2

## Context

[M2](../specs/M2/SPEC.md) packages Kash as one app container plus Postgres. It leaves the build and boot mechanics to implementation time.

## Decision

- **One configuration module.** `packages/core/src/config` holds the zod schema and `loadConfig`. `apps/web/src/server/env.ts` is the only runtime caller that passes `process.env` to it; `packages/db/src/migrate-cli.ts` and tooling read `DATABASE_URL` themselves. A test (`M2-U-3`) lists the allowed files and fails on any other read. Better Auth's own `BETTER_AUTH_SECRET` is not used: the secret is passed explicitly from `AUTH_SECRET`.
- **Entrypoint, not `instrumentation.ts`.** `docker/entrypoint.sh` runs `check-config.mjs` (exit 1, naming each bad variable), then `migrate.mjs`, then `server.js`. Validating before the server starts gives a deterministic non-zero exit (`M2-D-6`) instead of depending on how Next reports an error thrown at startup.
- **Helpers are bundled with esbuild** in the build stage (`migrate.mjs`, `check-config.mjs`), so the runtime image has no TypeScript tooling and no `node_modules` beyond what Next's standalone trace includes. The migrations folder is copied next to them and passed as an argument.
- **Advisory lock.** `runMigrations` holds `pg_advisory_lock` on a dedicated connection while Drizzle migrates, so instances starting together serialise (`M2-D-5`).
- **Pool errors are handled.** `createDb` registers `pool.on("error")`. Without it a restarted Postgres crashes the app with an unhandled `error` event, which is what `M2-D-7` caught.
- **Empty strings are unset.** Compose passes unset optional variables as empty strings, so the schema treats `""` as unset (`SMTP_PORT=` failed validation until this was fixed, found by the container test).
- **Health.** `GET /api/v1/health` runs `select 1` with a 2 s timeout; any failure is just `503 { status: "degraded", db: "down" }`. The `db` and `version` fields are optional in the contract schema so the M0 shape `{ "status": "ok" }` still parses.
- **Signup control** is enforced in Better Auth's `user.create.before` hook (403, `Signups are closed on this instance`), not only hidden in the UI.
- **Image:** Node 24 alpine, `turbo prune @kash/web --docker`, non-root uid 10001, `HEALTHCHECK` on the health endpoint. Compose uses `image:` with `build:` alongside, so `up` pulls and `up --build` builds.

## Alternatives considered

- Running TypeScript at boot with `tsx`: adds a toolchain and startup time to every container.
- Validating config in `instrumentation.ts`: moves the failure inside Next.
- Migrating from the app process on first request: races between instances and hides failures until traffic arrives.

## Consequences

Adding a variable means one schema entry, one line in `docker/.env.example` and one row in `docs/self-hosting.md`; `pnpm check:repo` fails until all three exist (`M2-DOC-1`).
