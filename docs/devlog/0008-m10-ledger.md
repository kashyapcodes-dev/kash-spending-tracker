# Devlog 0008: M10 ledger (accounts, transfers, surplus or deficit)

- **Date:** 2026-11-16 to 2026-11-17
- **Milestone:** M10
- **Agent and model:** Claude Code, Opus 5.5
- **Episode:** n/a

## Goal of the session

Implement the M10 spec end to end (schema and backfill, services, contract, API, UI, agent and MCP tools) and prove it with the spec's acceptance tests.

## Prompts

- The owner asked for the M10 spec to be implemented and tested in depth.

## What happened

1. Read the spec, ADR-0015, ADR-0002, ADR-0014 and the code it touches. Ran the suite first: green (545 web API tests).
2. Contract: `packages/contract/src/ledger.ts` holds the shared rules (`FLOW_SIGN`, `SOURCE_LEG_SIGN`, `flowTotals`, `ledgerResult`, `legsOf`, `accountBalance`, `transactionShapeIssues`) and the account and ledger-report schemas. `transfer` joined the transaction type; categories gained `kind`; summary and compare totals gained `result`.
3. Schema and migration `0006_ledger_accounts`: generated with drizzle-kit, then hand-edited so `account_id` is added nullable, backfilled, then made `NOT NULL`, with the composite keys and a conditional grant.
4. Services: `ledger-accounts.ts` (CRUD, default account, leg sums in SQL), transactions (accounts, transfer shape, category kind), reports (`ledger`), widgets (transfers left out unless asked for, `accountId` filter, `account` group), staging (target account, income category suggestions, transfer suggestions, accept as transfer), bank linking and sync, proposals (account references, kind checks at creation), agent tools `list_accounts` and `ledger_report`, and the same two in MCP.
5. Routes, the authz matrix, then the M10 tests at every layer. Then the UI: Accounts page (balances, add, edit, make default, deactivate, delete, transfer form, recent transfers), Ledger page, kind on the category manager, account selector on the transaction and import forms (hidden with one account), transfer suggestions in the review queue, Surplus or Deficit on any net stat.
6. Playwright: M10-E-1 and E-2, and the new pages added to the mobile no-overflow check. Screenshots of the three changed screens were checked by eye.

### The moment the transfer stops inflating the totals

Before M10, moving $200 from checking to savings meant an expense of $200 in one place and an income of $200 in another, or nothing at all. M10-E-1 records it as one row of type `transfer`. The dashboard still reads income $1,000, expenses $300, net $700 Surplus; the Accounts page shows Main down $200 and Savings up $200, and the total across accounts unchanged.

### Budget versus account

The owner asked whether a budget could simply be the account. It cannot without losing what a budget is for: it is the book that members share, with its categories, targets and currency, and one book holds several places where money sits. Bank sync already delivered several accounts per budget. So the budget stays the tenancy and authz unit and gains accounts inside it; a one-account user never sees them (the selectors appear only when there is a second account).

### Single entry over double entry

Double entry would make every row two balanced postings and turn categories into accounts. It is the truest ledger, but it replaces ADR-0002 and rewrites reports, widgets, import and the agent. What the owner asked for (money in and out by category, surplus or deficit, balances per account) needs only one more type and two columns. The invariant double entry would give for free is checked instead: the sum of the accounts' balance changes over a range equals the net (M10-U-4 on 400 generated rows, and the ledger report shows it).

## Decisions

- No new ADR. Refinements to ADR-0015 (still Proposed) are recorded in its new "Refinements during implementation" section and in the spec's Implementation notes: `is_default` defaults to false, category names unique per kind, the backfill splits a category used both ways, the zero-balance opening-date rule, `NO ACTION` foreign keys, kind enforced in the service only, `flow_type` for staged rows.
- Widget queries leave transfers out unless `filters.type` is `"transfer"`, so every measure agrees with the reports, not only `net`.
- The Surplus or Deficit label applies to every net stat rather than adding a display option, so dashboards saved before M10 get it too.
- `DELETE /accounts/{id}` refusals are `409`, like other state conflicts in the API.
- ADR-0002 is extended (a third type and an account per row), as the spec says. ADR-0002 itself anticipated a `transfer` type by a later ADR, and ADR-0015 is that ADR. If the owner sees this as a change to a locked decision, that is the open question.

## Agent mistakes and corrections

- Code was written before its tests, again. The M10 tests were written after the services, so none was seen failing against pre-M10 code. The backfill tests do run the migration on a database seeded at `0005`.
- First drafted the account foreign keys as `ON DELETE RESTRICT`. Caught before running anything, while reading the existing cascade test: RESTRICT is checked mid-cascade and would make budget deletion fail. Changed to `NO ACTION`; the existing "budget delete cascades" test covers it.
- First version of `ledger-sql.ts` wrote the signs with `sql.raw` (constants, but still raw SQL). The M6-AZ-6 scanner failed on the interpolated fragment in `query.ts`. Replaced with bound parameters and extended the scanner to check the ledger fragments as well.
- A regex that added `kind: "expense"` to `createCategory` bodies in `api.test.ts` also hit `createBudget`, `updateCategory` and `updateBudget` bodies. Those schemas are not strict, so tests would have passed while sending a meaningless field. Caught by grepping the replacements; reverted on those three lines.
- The transfer-suggestion test asserted that a $4.00 expense and a $4.00 income in another account a day later are not a transfer. By the rule they are. The fixture was wrong, not the code; changed the income to $5.00.
- The CSV helper in the new tests first used the built-in preset, which has `importIncome: false` and would have silently dropped every income row. Noticed by reading the preset before running; the tests use an explicit mapping.
- `tools/seed.ts` is not typechecked by `pnpm typecheck`, and it still called `categories.create` without `kind`. Found by checking it by hand; fixed, typechecked against the base config and run against a scratch database. The seed now has an income category, a savings account and a monthly transfer.
- Existing tests changed because behaviour changed on purpose: `createCategory` bodies need `kind`; summary totals carry `result`; M1-API-3 now changes the category before the type (a new type clears a category of the other kind); M7-U-4 used an expense category on an income row, which M10 refuses, so it now uses an income category; AZ-11 lists the two new read tools.

## Verification

- `pnpm lint`, `pnpm typecheck`, `pnpm check:repo`, `pnpm format:check`: pass.
- `pnpm test`: pass. New: `packages/db/src/ledger.test.ts` (16), `packages/core/src/reports/ledger.test.ts` (23), `apps/web/test/ledger.test.ts` (23), M10 rows in the authz matrix and an `M10-AZ-1` block, an MCP test, a UI renderer test.
- `pnpm test:e2e`: 45 passed, including M10-E-1 and M10-E-2; the mobile overflow check covers the two new pages.
- Not run: `docker/test/run.sh` (container acceptance tests). Not verified: the migration on a copy of a real production database; only on seeded test databases.

### Not done

- Category kind is not enforced by a database constraint (service only).
- Transfer suggestions pair pending staged rows only. A transfer whose other side was already accepted as an ordinary income or expense is not suggested; that row has to be fixed by hand (edit its type to transfer).
- Account balances include future-dated rows unless `asOf` is passed; the Accounts page does not pass it.
- No reconciliation, per-account currency or category hierarchy (non-scope).
- Seen and not fixed (pre-existing, out of scope): the desktop nav renders the pending-proposals badge twice.

## Next

- Owner: accept ADR-0015 (or reject its refinements).
- Run `docker/test/run.sh` and the migration against a restored backup before upgrading the real install.
