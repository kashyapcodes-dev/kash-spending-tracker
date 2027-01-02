# M11: Correctness fixes from the spec audit

- **Status:** In progress. Core, API and unit tests done; Playwright (M11-E-1, E-2), M11-API-6 and runbook CE-1 not yet.
- **Depends on:** M1, M5, M6, M7, M10
- **ADRs:** [0001](../../adr/0001-foundational-decisions.md), [0002](../../adr/0002-transactions-table.md), [0003](../../adr/0003-widget-query-dsl.md). New ADR: budget time zone and "today" (ADR-0016, written as part of this milestone).
- **Source:** findings 1 to 3 of [devlog 0009](../../devlog/0009-spec-audit.md).

## Goal

Three ways the code drifted from the money and date rules in `CLAUDE.md` are closed, and each closure is held by tests that fail on the current code. First, bank amounts become integer cents without floating point, and one malformed or zero-amount bank row can no longer fail a whole sync. Second, per-day averages divide by the days that have elapsed, so the classic dashboard matches the M1 dashboard it replaced. Third, every server-side "today" is the budget's calendar date, not the UTC date. Lint rules and meta-tests make the same mistakes fail the build if they come back.

## Scope

1. **Bank amounts [finding 1].**
   - Replace `toCents` in `packages/integrations/src/bank/types.ts` with `decimalToCents(value: string | number): number | null` in `packages/integrations/src/bank/amount.ts`. It works on the decimal string with integer arithmetic only. A `number` from Plaid's JSON is first converted with `String(n)`, and exponent notation is rejected. It accepts an optional leading sign, digits and at most two decimal places. It returns `null` for anything else (empty, `NaN`, `Infinity`, three or more decimals, exponent form, more than `MAX_AMOUNT_CENTS`; `@kash/integrations` takes a dependency on `@kash/contract` for that constant, which keeps the dependency direction because contract depends on nothing internal). The sign is returned separately (`{ cents, negative }`), so callers never call `Number()` on an amount to learn the sign.
   - `integrations` cannot import `core` (core depends on integrations), so this is a separate function. It is tested against the M1-U-1 table rows that apply to provider values: plain decimals, signs, `0.1`, `1.005`, empty, garbage.
   - Adapters (`plaid.ts`, `simplefin.ts`) do not drop rows. They map an unparseable amount to a `ProviderTransaction` with `amountCents: null` and an `issue` code.
   - The sync job (`packages/core/src/jobs/sync.ts`) skips rows whose `amountCents` is `null` or `0` before staging. It counts them by reason (`zero_amount`, `invalid_amount`) in the sync result and in the connection's `lastSyncSummary`, and logs only the code and count, never the row. A zero amount is not an error: authorisation holds and $0 verification charges are normal. The rest of the batch stages as usual.
2. **Per-day averages over elapsed days [finding 2].**
   - One shared function in `packages/core/src/dates.ts`: `elapsedDaysInclusive(range, today)`. It counts the inclusive days from `range.from` to `min(range.to, today)`, with a minimum of 1. When `range.from > today` (a wholly future range) it is the full inclusive count, so a planning view still divides by something meaningful.
   - `reports/summary` and `reports/compare` (`core/reports/aggregate.ts`) use it for `avgExpensePerDayCents`. `range.days` keeps its meaning (the inclusive length of the range); a new `range.elapsedDays` is added next to it. Both endpoints accept an optional `today` query parameter (`YYYY-MM-DD`). Without it they use the budget's today (Scope 3).
   - The widget query result gains `range.elapsedDays`, computed on the server from the request's `today`. `StatRenderer` in `packages/ui/src/widgets/renderers.tsx` uses it for "per day" and no longer computes days on the client.
   - `this_month`, `this_week` and `this_year` keep resolving to the whole period. Changing their range would pro-rate budget-versus-actual targets and drop future buckets from line charts, which is wanted behaviour. Only the per-day divisor changes.
   - The M6 implementation notes and ADR-0010 get a line recording this, since the original full-month divisor was an unrecorded deviation from M1.
3. **Budget-local "today" [finding 3].**
   - `budgets.timezone text not null default 'UTC'` holds an IANA zone name, validated with `Intl.supportedValuesOf('timeZone')` at write. It is set from the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone` when a budget is created (signup default budget and `POST /budgets`). It can be changed by the owner in budget settings. The migration backfills existing budgets with `'UTC'` (no guess). The settings page shows a one-time notice offering the browser's zone when the stored zone differs.
   - One function, `budgetToday(timezone: string, now: Date = new Date()): string` in `packages/core/src/dates.ts`, formats `now` in that zone with `Intl.DateTimeFormat('en-CA', { timeZone })`. Every server-side "today" goes through it, with the budget's zone passed from the `BudgetContext`. That covers the agent system prompt (`core/agent/agent.ts`), the sync window (`core/jobs/sync.ts`), the default widget `today` (`core/services/widgets.ts`), connections (`core/services/connections.ts`), default-account opening dates (`core/services/ledger-accounts.ts`, `core/services/budgets.ts`) and the test fake model in `apps/web/src/server/container.ts`.
   - Provider timestamps: SimpleFIN `posted` (epoch seconds) is converted to a calendar date in the budget's zone, passed into `mapSimplefinTransaction`, instead of via `toISOString()`. Plaid's `date` is already a calendar date and is used as is.
   - The client keeps sending `todayLocal()` where it does now. A client-supplied `today` wins over the budget's zone for that request, because the person looking at the screen is the best judge of their today.
4. **Regression guards.**
   - ESLint rule `kash/no-utc-date-slice` in `packages/config`: it flags `.toISOString().slice(0, 10)`, `.toISOString().split("T")`, `.toISOString().substring(0, 10)`, and `new Date(<string>)` where the string is a `YYYY-MM-DD` value, in `apps/*/src` and `packages/*/src` excluding tests. The fix it suggests is `budgetToday` or a calendar-date helper. Existing correct uses that format real timestamps (`createdAt`, `updatedAt` as ISO strings) are allowed only with an inline disable comment that says why.
   - ESLint rule `kash/no-float-money`: it flags `parseFloat`, `toFixed`, and `* 100` / `/ 100` on an identifier whose name contains `amount`, `cents`, `price` or `balance`, outside `packages/ui` and `apps/web/src/components` display formatting. `Number(` on such identifiers is flagged everywhere except the money parsers themselves.
   - Both rules get fixture tests in the style of the M0-CI-2 boundary rule test (a failing fixture and a passing fixture).

## Non-scope

- Per-user time zones. The zone belongs to the budget, because the ledger is shared and a day must mean the same thing to every member.
- Changing the meaning of date presets, or adding a `month_to_date` preset.
- Multi-currency or currencies with other than two minor units. `decimalToCents` assumes two decimal places, like `parseMoney`. A currency with other minor units is a later ADR.
- Backfilling dates of already-staged or accepted SimpleFIN rows. Rows already accepted keep their date. The devlog notes how many rows on the owner's instance would have differed.
- Fixing finding 4 onward from devlog 0009 (commits, ADR numbering, version). Those are housekeeping, not part of this spec.

## Data model changes

- `budgets`: add `timezone text not null default 'UTC'`. Generated by drizzle-kit as migration `0007_budget_timezone`.
- `bank_connections`: add `last_sync_summary jsonb null`, holding `{ staged, updated, skipped: { zero_amount, invalid_amount } }` from the latest sync. It holds no row data and no amounts.

## API endpoints

| Method | Path                                                     | Purpose                                                                         | Authz rule                                        |
| ------ | -------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------- |
| POST   | `/api/v1/budgets`                                        | Changed: optional `timezone` (IANA); invalid → `422`                            | Authenticated (unchanged)                         |
| PATCH  | `/api/v1/budgets/{budgetId}`                             | Changed: `timezone` may be updated                                              | Owner (unchanged); editor `403`, non-member `404` |
| GET    | `/api/v1/budgets/{budgetId}` and `/api/v1/me`            | Changed: budgets carry `timezone`                                               | Member / authenticated (unchanged)                |
| GET    | `/api/v1/budgets/{budgetId}/reports/summary`, `/compare` | Changed: optional `today`; `range.elapsedDays` in the response; per-day uses it | Member (unchanged)                                |
| POST   | `/api/v1/budgets/{budgetId}/widgets/query`               | Changed: result `range.elapsedDays`                                             | Member (unchanged)                                |
| GET    | `/api/v1/budgets/{budgetId}/bank-connections`            | Changed: `lastSyncSummary` per connection                                       | Member (unchanged); never includes row data       |

All schema changes start in `packages/contract`. No endpoint is added, so the authz table gains no rows. The existing rows must pass unchanged.

## UI

- Budget settings: a "Time zone" select (owner only), defaulting to the stored zone. When the browser's zone differs: "This budget uses UTC. Your device is in America/Los_Angeles. Use that?" with one button.
- New budget dialog and signup: no visible field. The browser's zone is sent silently.
- Dashboard: the Expenses stat's "per day" uses `elapsedDays`. Nothing else visibly changes.
- Bank connections: below last sync time, "Skipped 2 rows with a zero amount" (or invalid amount) when `lastSyncSummary` has skips.

## Acceptance tests

Each test is written first and shown failing against the pre-M11 code (the devlog records the failing run).

### Authz

- `M11-AZ-1` An editor cannot change `timezone` (`403`); a non-member gets `404`; the existing matrix passes unchanged.

### Unit

- `M11-U-1` `decimalToCents` table: `"12.50"`→1250, `"-3"`→300 negative, `"0.1"`→10, `"0.29"`→29, `12.3` (number)→1230, `"1.005"`→null, `"1e3"`→null, `1e-7` (number)→null, `""`→null, `"abc"`→null, `"Infinity"`→null, a value above `MAX_AMOUNT_CENTS`→null, `"0.00"`→0. A static check asserts that `amount.ts` contains no `Number(`, `parseFloat`, `*` or `/`.
- `M11-U-2` Plaid and SimpleFIN adapters: a zero, a negative zero and a garbage amount each map to a row with `amountCents` `0` or `null` and the right `issue`. A `"-0.00"` SimpleFIN amount is not typed as income by sign.
- `M11-U-3` `elapsedDaysInclusive`: today mid-range, today on `from`, today on `to`, today after `to`, a wholly future range, a one-day range. The suite runs under `TZ=Pacific/Kiritimati` and `TZ=Pacific/Pago_Pago`, like M1-U-2.
- `M11-U-4` `budgetToday`: for an instant of `2026-11-24T03:30:00Z`, it returns `2026-11-23` for `America/Los_Angeles`, `2026-11-24` for `UTC`, and `2026-11-24` for `Pacific/Kiritimati`. It handles a DST transition day in `America/New_York`. The result is independent of the process `TZ`.
- `M11-U-5` SimpleFIN `posted` of `2026-11-24T03:30:00Z` with a budget zone of `America/Los_Angeles` gives date `2026-11-23`.
- `M11-U-6` Lint rule fixtures: `no-utc-date-slice` and `no-float-money` each fail their bad fixture and pass their good one.
- `M11-U-7` Meta-test: `pnpm lint` over the real source reports zero `no-utc-date-slice` and `no-float-money` violations, and every inline disable of either rule carries a reason comment.

### API behaviour

- `M11-API-1` Sync against the fake provider with one `0.00` row, one garbage-amount row and three good rows: the sync succeeds, stages three rows, the connection stays `active` with `lastError` null, and `lastSyncSummary.skipped` is `{ zero_amount: 1, invalid_amount: 1 }`. On the current code this sync fails.
- `M11-API-2` `reports/summary` for `2026-11-01..2026-11-30` with `today=2026-11-23` and 85,198 cents of expenses: `avgExpensePerDayCents` is 3704, `range.days` is 30, `range.elapsedDays` is 23. A past range (`today` after `to`) is unchanged from today's behaviour.
- `M11-API-3` The widget batch for the `classic` template with `today=2026-11-23` returns `range.elapsedDays: 23`. The classic per-day figure equals `reports/summary`'s `avgExpensePerDayCents` for the same range and `today`. This tightens M6-U-6, which compared like with like and so missed the bug.
- `M11-API-4` A budget in `America/Los_Angeles`: with the clock fixed at `2026-12-01T05:00:00Z` (still Nov 30 locally), the agent system prompt says today is `2026-11-30`, the sync window ends on `2026-11-30`, and a new account's opening date is `2026-11-30`.
- `M11-API-5` `POST /budgets` with `timezone: "Mars/Olympus"` → `422`; with `"Europe/Berlin"` it is stored and returned. A budget created without one is `UTC`.
- `M11-API-6` Migration `0007` on a seeded pre-M11 database: every budget has `timezone = 'UTC'`, and report totals are identical before and after.

### End to end

- `M11-E-1` With the Playwright clock and the browser time zone fixed (`timezoneId: "America/Los_Angeles"`, clock at `2026-11-24T03:30:00Z`): sign up, add an expense of $46.00 dated today, and open the dashboard. The Expenses stat reads "$2.00 per day" (46.00 ÷ 23 elapsed days), and the budget's stored zone is `America/Los_Angeles`.
- `M11-E-2` Budget settings: change the time zone to `Europe/Berlin`, reload, and it is kept. A viewer sees the zone and no control.
- Chrome runbook check `CE-1` in the Chrome e2e runbook (not in the repository) passes.

## Demo end state

The audit's failing CE-1 run sits beside a passing one: the dashboard's per-day figure equals the summary API's to the cent. A fake bank feed containing a $0.00 authorisation hold syncs cleanly, with "Skipped 1 row with a zero amount" shown. At 8 pm in Los Angeles on the last day of the month, the chat agent still says it is that month. `pnpm lint` fails on a planted `toISOString().slice(0, 10)`.

## Devlog prompt

Film and write: how three rules written in `CLAUDE.md` were broken anyway by an agent that had read them, and why tests passed. M6-U-6 compared the code with itself. The bank fixtures never had a $0 row. Every test machine was in a time zone where UTC and local agreed during working hours. Show each new test failing on the old code. Discuss rules as prose versus rules as lint, and what a budget's time zone means for a household spread across zones.

## Locked decisions covered

None are re-opened. This milestone enforces existing rules in ADR-0001 and `CLAUDE.md`: Quality, money as integer minor units ([ADR-0002](../../adr/0002-transactions-table.md)), and transaction dates as calendar dates. Adding `budgets.timezone` extends the data model without changing a locked decision. If the owner reads it as one, stop and decide first.
