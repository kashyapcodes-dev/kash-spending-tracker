# ADR-0016: Budget time zone and "today"

- **Status:** Accepted
- **Date:** 2026-11-23
- **Milestone:** M11

## Context

Transaction dates are calendar dates, but the server computed "today" as the UTC date (`new Date().toISOString().slice(0, 10)`). For a user in Los Angeles that is tomorrow from 4 pm or 5 pm onward, so the agent, bank-sync windows, default opening dates and per-day averages were off by a day in the evening. Every test machine ran in a zone where UTC and local agreed during working hours.

## Decision

- `budgets.timezone` (IANA name, default `'UTC'`) belongs to the budget, not the user: the ledger is shared and a day must mean the same thing to every member. It is validated against `Intl.supportedValuesOf('timeZone')`, set from the browser's zone on creation, and editable by the owner.
- One function, `budgetToday(timezone, now)` in `packages/core/src/dates.ts`, formats the instant in the zone. Every server-side "today" uses it. A client-supplied `today` wins for that request.
- SimpleFIN `posted` timestamps become calendar dates in the budget's zone. Plaid dates are already calendar dates.
- Per-day averages divide by `elapsedDaysInclusive(range, today)`, not the range length. Presets keep resolving to whole periods.
- `kash/no-utc-date-slice` and `kash/no-float-money` ESLint rules make the old mistakes fail the build.
- Existing budgets are backfilled with `'UTC'` (no guess); already-accepted rows keep their dates.

## Consequences

- Budgets created before M11 behave as before until the owner accepts the device-zone offer in settings.
- Currencies with other than two minor units remain out of scope for `decimalToCents`.
