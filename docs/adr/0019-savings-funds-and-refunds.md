# ADR-0019: Savings funds and refunds

- **Status:** Accepted
- **Date:** 2027-01-02
- **Milestone:** M10 ([issue #21](https://github.com/kashyapcodes-dev/kash-spending-tracker/issues/21))

## Context

A member sets money aside each month in a savings account for one purpose, such as travel, pays for trips by credit card, later moves money back to checking and pays the card from there. Kash needs to show how much of that fund is left and how much checking is still owed from it, without counting any money twice: a move between own accounts is not spending, the card charge is.

The ledger of [ADR-0015](0015-ledger-accounts-and-transfers.md) records the accounts and transfers but has no way to say which account pays for a category. It also has no refund: money coming in is either income or half of a transfer, so a refunded purchase would leave spending overstated.

## Decision

### Refunds are a transaction type

`refund` is a fourth transaction type: money into an account, carrying an expense category. It lowers spending in the month it is dated and is never income.

| type     | category kind | net | spending | own account           |
| -------- | ------------- | --- | -------- | --------------------- |
| expense  | expense       | -1  | +1       | -1                    |
| income   | income        | +1  | 0        | +1                    |
| refund   | expense       | +1  | -1       | +1                    |
| transfer | none          | 0   | 0        | -1 (destination `+1`) |

- A category is required when a refund is created, becomes a refund or has its category cleared. Deleting the category leaves an uncategorised refund, which still lowers spending.
- Category and month totals subtract refunds. Counts, averages and largest expenses describe purchases only. A category excluded from reports excludes its refunds.
- Filtering on `type=expense` means the expense side: expenses and refunds.
- A staged money-in row is accepted as a refund only when marked as one (`asRefund`) with an expense category.

### Only the link is stored

A fund is a row in `category_funds`: category, account and start date. One category has one fund account and one account funds one category. Every fund figure (balance, set aside, spent, owed back, available, planned) is computed when read, from the ledger rows, by one pure function. Editing, backdating or re-categorising a row therefore needs no recalculation, and unlinking changes no transaction or balance.

The link is a table and not columns on `categories`: the account reference is composite with `budget_id` ([ADR-0014](0014-database-roles-and-composite-keys.md)), and clearing only its account column when the account is deleted needs `ON DELETE SET NULL (column)`, which Drizzle cannot express. A link table cascades from either side and holds the one-to-one rule in two constraints.

### Owed back and refunds

Owed back is a running total in date order from the start date, never below zero. Spending in the category paid from another account adds to it; a transfer out of the fund account lowers it; a refund received into any account other than the fund account lowers it. A refund received into the fund account leaves owed back unchanged: the money is already in the balance, so it raises available once and not twice. It still lowers spent, and it never counts as set aside.

### Transfer suggestions

Staging never suggests a transfer between a `savings` account and a `credit` account. A fund moves money back to checking and checking pays the card, so both moves pair correctly whichever order the statements are staged in.

### Approved answers to the spec's open questions

1. A refund is money in, to any account, marked as a refund of an expense category. It is not income. It works for any expense category, linked to a fund or not.
2. A refund received outside the fund account after checking has been paid back does not raise available until the money is moved into the fund.
3. One account funds one category; a second link is refused.
4. Card spending counts against a fund from the start date set when linking, prefilled with the account's opening date.
5. Set aside is all money that came into the fund, including what was in it at the start date, not reduced by money moved out.
6. A refund paid into the fund account while money is owed raises available by the refund once and leaves owed back unchanged.

## Alternatives considered

- **Stored or cached fund totals.** Every path that changes a transaction would have to keep them right.
- **Fund columns on `categories`.** See above: the delete behaviour cannot be expressed.
- **A refund as `income` with an expense category.** Every income total would have to check the category kind, and deleting the category would turn the refund back into income.
- **Treating any money-in row given an expense category as a refund.** A wrong pick would change what a row means without saying so.
- **Re-matching all staged rows to pick transfer pairs.** More code and a new suggestion life cycle; excluding savings to credit gives the required result.
- **Fund figures on the ledger report.** Planned would depend on the range being exactly one year, and reading a fund would load every row.

## Consequences

- A missed `type === 'expense'` comparison does not fail to compile, so every report needs a test with a refund in it.
- A month holding only a refund has negative spending, which charts must cope with.
- Postgres cannot drop an enum value, and older code would misread refund rows.
- A real card payment made straight from savings is no longer suggested; it can still be recorded by hand. The exclusion does not cover a fund kept in a `checking` or `cash` account.
- The built-in CSV presets skip money in, so refunds and card payments reach review only when income import is ticked.
- A refund of one fund's category paid into another fund's account shows as available in both.
- Fund figures read a fund's rows from its start date on every request. Fine at household size; not measured.
