# ADR-0010: M6 widgets and dashboards choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M6

## Context

[M6](../specs/M6/SPEC.md) turns the fixed dashboard into a grid of declarative widgets backed by the query DSL of [ADR-0003](0003-widget-query-dsl.md). The spec left several details to implementation time. None of these reopen ADR-0001 or the DSL's closed, schema-validated shape; they extend it.

## Decision

**DSL extensions (additive, same closed zod schemas)**

- A `net` measure (income minus expense) so the classic "Net" stat is one query.
- A `category_targets` query source, used only by `budget-vs-actual`. Monthly targets are pro-rated by inclusive day count for partial months.
- A widget display option `showPerDay`.
- `limit` is optional. Default 100 for category, type and rows; time buckets are capped at 1000.
- `all_time` resolves from the budget's earliest transaction.
- The batch body takes an optional `today` (the caller's local date) so presets such as `this_month` do not depend on the server's clock or time zone.

**Execution**

- The compiler builds Drizzle queries from fixed `sql` fragments over columns only; no user text is ever concatenated. A static test scans `packages/core/src/widgets/query.ts` (M6-AZ-6).
- A batch runs in one transaction with `set local statement_timeout = 5000`, de-duplicates identical queries, and returns a per-slot error object for an execution failure. A query that does not validate (unknown field, wrong type) is a `422` for the whole batch, because that is a client bug rather than data state.

**Dashboards**

- Per user, per budget, stored as a validated jsonb document. The first `list` creates the default from the `classic` template under `pg_advisory_xact_lock`. At most 20 per user per budget, 40 widgets each; a partial unique index allows one default.
- `PUT` carries the `updatedAt` the client last read; a value older than the stored one is `409` (stale write). A newer value is accepted.
- Removing a member deletes their dashboards in that budget.
- Templates live in `packages/contract`, not `packages/ui`, because `packages/core` creates the default dashboard and must not import UI code. They are parsed through the same schema at load, so an invalid template fails at startup. `mergeTail` (the "Other" merge for `maxItems`) lives there too, so `packages/ui` does not pull in `core` and `db`.

**UI**

- `react-grid-layout` for drag and resize; recharts for charts. Every chart has a "View as table" switch as its text alternative. Widget titles are rendered as React text, so markup in a title is shown, never executed.
- Mobile (under 768px) is a single column sorted by position, with editing disabled.
- Edits autosave after 800 ms; Undo keeps the last 30 states in memory. A `409` shows a "changed elsewhere" banner with Reload instead of overwriting.
- Widget results are POSTs, which the service worker cannot cache. The last batch result per budget, dashboard and range is stored in Cache Storage under `kash-data-widgets`, so the M4 sign-out cleanup deletes it and the dashboard still renders offline. The worker no longer treats `widgets/query` and `widgets/validate` as writes (they never write); before this, every dashboard load wiped the user's cached reads.
- `packages/ui` is a Tailwind source: `apps/web/src/app/globals.css` adds `@source` for it, otherwise its utility classes are not generated.

## Consequences

- The agent in M7 can create a widget with the same JSON a user pastes into the Advanced tab; `validateWidget` is the shared check.
- Adding a widget type is one entry in the registry plus a renderer and a contract schema.
- Offline widget data is only as fresh as the last online visit for that exact range.

## Amendment (M11)

The stat widget's "per day" figure originally divided by the full range length, an unrecorded deviation from M1. It now divides by `range.elapsedDays` (days from `from` to `min(to, today)`, at least 1), computed on the server. See [ADR-0016](0016-budget-time-zone-and-today.md).
