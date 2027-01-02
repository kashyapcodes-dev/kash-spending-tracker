# Devlog 0004: M6 widgets and dashboards

- **Date:** 2026-11-14
- **Milestone:** M6 (M3 skipped; mobile parts of M4 left as built)
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not yet published

## Goal of the session

Implement M6: a query DSL executor, widget renderers, per-user dashboards, templates, category targets and the editing UI.

## Prompts

1. The owner noted that the mobile work should also have been deferred, and asked to continue with M6 and M7.
2. The owner asked the agent to continue.

## What happened

1. **Contract first.** `widgets.ts` (queries, results, specs, dashboards, targets), templates, 12 new endpoints in the one registry; the OpenAPI document, typed client and authz matrix picked them up.
2. **Core.** Date presets and ranges (tested under extreme time zones), the query compiler and executor, widget, dashboard and target services, all behind `requireBudgetRole`.
3. **Tests.** `M6-U-1` to `U-7`, `M6-AZ-1` to `AZ-6`, `M6-API-1` to `API-7` against a hand-computed fixture.
4. **UI.** `packages/ui` widget registry and renderers; the new dashboard page with edit mode, widget editor (form, live preview, Advanced JSON), dashboard picker and range control; a target column on the categories page.
5. **E2E.** `M6-E-1` to `E-7`; the whole suite (28 tests) passed three runs in a row.

## Decisions

[ADR-0010](../adr/0010-m6-widgets-and-dashboards-choices.md).

## Agent mistakes and corrections

- **Wrong hand calculation in a test.** I assumed 1 Nov 2026 was a Monday for week buckets; it is a Sunday. The executor was right, the test was wrong. Same for a leap-day `last_30_days` start date.
- **Typing fights.** Template input-vs-output zod types, and recharts `Tooltip` formatter receiving `ValueType | undefined`, both failed typecheck before anything ran.
- **Every dashboard load wiped the offline cache.** The M4 service worker treats any non-GET under `/api/v1/` as a write and deletes the user's cached reads. Widget queries are POSTs that only read, so loading the dashboard destroyed the cache the same page had just filled. Found by the old `M4-E-6` offline test failing with "You are offline". Fix: exempt `widgets/query` and `widgets/validate`.
- **Charts rendered at zero height, then at page size.** `packages/ui` is outside the app directory, so Tailwind never generated its classes (`relative`, `absolute`, `inset-0`...). Found by a Playwright `hidden` assertion and then a screenshot. Fix: `@source` in `globals.css`. A second, smaller bug in the same area: the editor preview shrank under flexbox until `shrink-0`.
- **Old e2e tests broke by design.** `M1-E-1/2` used `stat-total-income`-style test ids and `M4-E-5/6` expected the old table; they now use the classic dashboard's ids and its "Recent expenses" table.
- **The container smoke test (M2-D-2) broke too**, same stale `stat-total-expenses` id in `e2e-docker/`. Only `docker/test/run.sh` runs it, so the normal e2e run did not notice; running the container tests after the UI change caught it.
- **Flaky-looking drag test was a scroll problem.** The resize handle was below the fold, so the mouse moved off screen; the test now scrolls first and waits for Saving then Saved before reloading.
- **Prettier and scripted replaces** again: a replace silently did nothing after reformatting. Verified with grep.

## Not verified

CI has not run. No real device or touch drag on mobile (editing is disabled there by design). Chart accessibility was not audited beyond the table alternative. Drag and resize are tested with synthetic mouse events in Chromium only.
