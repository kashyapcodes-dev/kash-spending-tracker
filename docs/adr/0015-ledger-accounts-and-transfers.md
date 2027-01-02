# ADR-0015: Budget is the ledger; accounts, transfers and category kinds

- **Status:** Proposed
- **Date:** 2026-11-16
- **Milestone:** M10

## Context

The owner wants money in and out to be fully accounted for, like a ledger: income and expenses are grouped by category, and what is left over is a surplus (net positive) or a deficit (net negative). Today a budget has transactions typed `income` or `expense` with positive cents ([ADR-0002](0002-transactions-table.md)), a flat category list with no kind, and no accounts or balances. A transfer between two of the user's own accounts counts as an expense and an income, which inflates both totals. Net is computed in two places (`packages/core/src/reports/aggregate.ts` and `packages/core/src/widgets/query.ts`).

The owner asked whether a budget can itself be the account.

## Decision

### Budget is the ledger, accounts live inside it

A budget stays the tenancy and authz unit: members, roles, categories, targets, currency. It is the book. It is not an account, because one book holds several places money sits (checking, cash, a card), and a move between them is neither income nor expense. New `accounts` table, scoped to a budget:

```
accounts
  id                     uuid primary key
  budget_id              uuid not null references budgets(id) on delete cascade
  name                   text not null            -- unique per budget, case-insensitive
  kind                   enum('cash','checking','savings','credit') not null
  opening_balance_cents  integer not null default 0   -- may be negative (credit)
  opening_date           date not null
  is_active              boolean not null default true
  is_default             boolean not null default false -- exactly one per budget (partial unique index)
```

Every budget gets one default account on creation. A one-account user never has to see it.

### Transactions get an account and a third type

- `transactions.account_id uuid not null` (composite FK with `budget_id`, as in [ADR-0014](0014-database-roles-and-composite-keys.md)).
- `transaction_type` enum gains `transfer` (the escape hatch ADR-0002 left open). A transfer is one row: `account_id` is the source, `to_account_id` the destination. `amount_cents` stays positive. CHECK: `to_account_id` is set if and only if type is `transfer`, differs from `account_id`, and `category_id` is null.
- Amounts stay positive integer cents; direction still comes from `type`.

### Category kind

`categories.kind` is `income` or `expense`. A transaction's category kind must equal its type (enforced in the service and by a composite check where possible). Income now has real categories (salary, interest), so the ledger lists money in by source as well as money out.

### Ledger arithmetic (single entry)

- Income total = sum of `income`. Expense total = sum of `expense`. Transfers are excluded from both.
- **Net = income - expense.** Positive is a **surplus**, negative a **deficit**. Zero is break-even. The UI says surplus/deficit; the API keeps `netCents` and adds `result: "surplus" | "deficit" | "even"`.
- Account balance at date D = `opening_balance_cents` + income in the account - expense in the account + transfers in - transfers out, over rows dated on or after `opening_date` and up to D. Credit accounts use the same formula; a negative balance is money owed.
- Sum of balances change over a period = net, which is the check that the ledger is whole.
- One shared function defines these rules. `aggregate.ts` and `widgets/query.ts` both use it, and the parity test (`apps/web/test/widgets.test.ts`) keeps them equal.

### Migration

Backfill creates one default account per budget (opening balance 0, opening date = earliest transaction date or the budget's creation date), sets `account_id` on every transaction, and links existing `bank_accounts` to their own `accounts` rows with the `bank_account_id` transactions moved onto them. Category kind is backfilled from usage: a category used by any expense is `expense`; unused categories are `expense` (the only prior use). Existing income keeps no category.

## Refinements during implementation (M10, 2026-11-17)

The status is still Proposed; these refine the decision above without changing it.

- `is_default` defaults to `false` (a default of `true` would collide with the one-default index on the second account).
- Category names are unique per budget and kind, so "Refunds" can be both money in and money out.
- Backfill: a category used only by income becomes `income`. One used by both is split; its income rows move to an income twin with the same name. No row loses its category. ("Existing income keeps no category" assumed income had none; the M1 API allowed it.)
- An account with a zero opening balance opens with its first transaction: the service moves `opening_date` back when an earlier row lands in it. Otherwise a new budget's default account would hide every back-dated row from its balance.
- Transactions reference accounts with `NO ACTION`, not `RESTRICT`, because RESTRICT is checked mid-cascade and would block deleting a budget.
- Category kind is enforced in the service only. A composite key `(budget_id, category_id, type) -> categories(budget_id, id, kind)` would need one enum for both columns; not worth it while every write path goes through the service.
- The SQL forms of the rules (`packages/core/src/reports/ledger-sql.ts`) are built from `FLOW_SIGN` and `SOURCE_LEG_SIGN` in `packages/contract/src/ledger.ts`, with the values bound as parameters. The parity tests are `apps/web/test/widgets.test.ts` (M6-U-6) and `apps/web/test/ledger.test.ts` (M10-API-1, and SQL balances against `accountBalance`).
- Staged rows get their own `flow_type` enum: a bank row is money in or out until a person records it as a transfer.

## Alternatives considered

- **Budget equals account.** Simplest, but a budget is shared with members and holds categories and targets across everything. Bank sync already delivers several accounts per budget. Transfers could not be told from income and expense.
- **Double entry** (balanced postings, categories as accounts). The truest ledger, but it replaces ADR-0002, and rewrites reports, widgets, import and the agent. Single entry with transfers gives surplus/deficit and balances at a fraction of the cost. Revisit if multi-currency or investments arrive.
- **Two rows per transfer** (out leg, in leg, shared group id). Matches bank feeds, but every query must dedupe legs. One row with `to_account_id` keeps totals simple; bank-feed pairing happens at review time.
- **Signed amounts.** Rejected in ADR-0002 and still rejected.

## Consequences

- Totals become correct across multiple accounts; transfers no longer inflate income and expenses.
- Every write path (manual, CSV, Plaid, SimpleFIN, agent proposals) must supply or default an account.
- Widget DSL ([ADR-0003](0003-widget-query-dsl.md)) gains `accountId` filter/group key and the `transfer` type; its `net` measure excludes transfers.
- A larger test surface: account authz, transfer rules, balance arithmetic, backfill.
- Revisit: reconciliation (statement balance versus ledger balance), per-account currencies, category hierarchy.
