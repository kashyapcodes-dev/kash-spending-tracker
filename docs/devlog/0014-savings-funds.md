# Devlog 0014: savings funds

- **Date:** 2027-01-02
- **Milestone:** M10 (issue 21)
- **Agent and model:** Claude Code; this entry written by Claude Sonnet 5.6
- **Episode:** not yet published

## Goal of the session

Show what is left in a savings fund set aside for one category, and what checking is still owed from it.

## Prompts

Summarised.

1. The owner's issue described moving money into travel savings each month, paying trips by card and moving the money back, and asked to see what is left without counting anything twice.
2. The spec and plan were approved. One change came with the approval: a refund paid into the fund account must not count twice.
3. The agent was then asked to build the planned tasks one at a time, starting with the decision record.

## What happened

1. Design: two independent drafts were compared and combined.
2. Recorded the refund type, the derived fund figures and the transfer pairing rule.
3. A money-in bank or CSV row can be accepted as a refund. The category must be chosen: the staged suggestion is for income.
4. Fund figures and the funds report, computed on read by one pure function.
5. Fund account linking on the Categories page and a fund panel there and on the dashboard, with end-to-end tests in both themes and at phone width.
6. Refund entry on Expenses, accepting money-in rows as refunds on Review, and widgets that take negative totals.
7. An end-to-end check of the whole example: a year of a travel fund entered step by step, and the June moves again from three bank statements. The statements use a budget of their own, because rows already entered by hand are only flagged as duplicates.

## Decisions

[ADR-0019](../adr/0019-savings-funds-and-refunds.md).

## Agent mistakes and corrections

- The first definition of owed back lowered it for every refund, so a refund paid into the fund account raised available twice: once through the balance and once through owed back. Both design drafts flagged it, and the rule was changed at plan approval.
- The transfer suggestions could pair savings with the credit card: two of six staging orders failed in the new test before the fix.
- Interpolating local SQL fragments for refunds tripped the source scan that guards agent queries (M6-AZ-6); the fragments were inlined.
- A new route file had formatting drift, caught by `format:check`.
- Editing a row inline in a deactivated category silently cleared the category; found while adding refund entry and fixed.
- The end-to-end check found the fund panel stuck on "Loading funds" after changing the period quickly: an older request answered last and replaced the newer figures. The shared `useLoad` hook now keeps only the latest request, which covers every screen that uses it.
- The proposal card showed a proposed refund create or delete like an expense, so an approver could not tell which way the money went. The coding task noted it as a follow-up and the milestone review raised it as a bug; refund rows now carry the same "Refund" label as the Expenses list.
- The new spec section left one endpoint row outside its table in the M10 spec; the review caught it.

## Verification

The repository's `.sr-checks` (lint, typecheck, unit and security tests, build, format and repository checks) and the full Playwright suite, 77 tests. One run failed a bank sync test (`M5-E-3`) that this work does not touch and passed on rerun.

QA ran every acceptance criterion on the built app from a fresh clone, including an upgrade of existing data from the previous schema. Docker Desktop stopped during that run; the remaining product runs used a temporary local Postgres.

## Next

Minor review findings left open:

- Years before a fund started still show its opening balance and a plan.
- A failed account load hides the fund linking section without an error.
- ADR-0019 says rows are read from the start date, but all dates are loaded and filtered in the calculation.
- The "expense side" and refund sign rules are repeated in a few places, and some fund types lack docstrings.
- A card refund imported with a built-in CSV preset needs "Import income too" ticked.
