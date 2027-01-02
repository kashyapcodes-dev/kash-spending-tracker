# Devlog 0010: M11 correctness fixes

- **Date:** 2026-11-23
- **Milestone:** M11
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not published

## Prompts

1. "Implement Spec M11 in this repo under docs/specs/M11/SPEC.md"

## What happened

1. Bank amounts: `decimalToCents` (integer arithmetic on the decimal text) replaces `toCents`; adapters keep bad rows with `amountCents` `0`/`null` and an `issue`; the sync job skips them, counts them and stores `lastSyncSummary`.
2. Per-day averages: `elapsedDaysInclusive`, `range.elapsedDays` on summary, compare and widget results; `StatRenderer` uses it.
3. Budget time zone: `budgets.timezone`, migration `0007_budget_timezone`, `budgetToday` everywhere a server "today" was used, SimpleFIN `posted` converted in the budget zone, settings card, silent zone on create and signup.
4. Lint rules `kash/no-utc-date-slice` and `kash/no-float-money` with fixture and meta tests. The first real hit was `Number(amountCents)` in `agent/proposals.ts`.

## Not done / not verified

- The tests were written together with the fix; I did **not** run each against the pre-M11 code, so the spec's "shown failing first" step is not recorded here.
- `M11-API-6` (migration on a seeded pre-M11 database), `M11-E-1`, `M11-E-2` (Playwright) and Chrome runbook `CE-1` were not written or run.
- Signup sets the zone with a follow-up PATCH from the browser, not in the signup call itself.
