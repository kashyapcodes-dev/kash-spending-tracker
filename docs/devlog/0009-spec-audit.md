# Devlog 0009: Audit of implemented specs

- **Date:** 2026-11-23
- **Milestone:** M0, M1, M2, M4, M5, M6, M7, M9, M10 (audit only; M3 and M8 are not started)
- **Agent and model:** Claude Code, Claude Opus 5.5
- **Episode:** not published

## Goal of the session

Check the repository against every spec marked implemented: the automated suites, a map from acceptance-test IDs to tests, a static pass over the non-negotiable rules in `CLAUDE.md`, and hands-on checks in Chrome, written down so they can be repeated.

## Prompts

1. "You are responsible for auditing and checking this repo against the specs found in @specs. Almost all of them have been implemented so only audit the ones that are marked as completed. In addition to the code/test audit you also have chrom plugin for verifying the actual functionality itself. When you are running e2e tests in chrome, document them so they become repeatable."

## What happened

1. Ran on the working tree of `feat/m9-security` (M10 is uncommitted there): `pnpm lint`, `typecheck`, `check:repo`, `format:check`, `test`, `test:security` and `test:e2e`. All exited 0. Vitest: about 980 tests across 10 packages. Playwright: 45 passed. `lint` and `typecheck` were Turborepo cache hits.
2. Pulled every acceptance ID from the nine implemented specs (242 IDs) and grepped the tests for each. Every automatable ID is referenced except where a file uses short names (M5 and M7 tests write `AZ-1` under an `M5-AZ` or `M7` describe block). The `M0-CI-*` IDs are CI steps in `.github/workflows/ci.yml`. `M7-AZ-10` is covered by the generated matrix (`listAgentAudit` has `access: "owner"`). The manual IDs (`M5-M-1`, `M7-M-1/2`, `M9-M-1/2/3`) are still not done, as their specs say.
3. Static pass: no Drizzle in route handlers, no TypeScript-rule violations found for `any`, no `.js` source files (only `postcss.config.mjs` and the compiled `public/sw.js`), no `dangerouslySetInnerHTML` or `eval`, no `fetch(` in core or integrations outside the guarded fetch.
4. Chrome, against a production build on a seeded throwaway database. Recorded as a Chrome e2e runbook (not in the repository), checks CE-1 to CE-6.

## Findings

Ordered by severity. Nothing was fixed in this session.

1. **Bank amounts go through floating point, and a zero amount breaks a sync** (M5, CLAUDE.md "Money is integer minor units"). `packages/integrations/src/bank/types.ts` `toCents = Math.round(Math.abs(Number(n)) * 100)`. Tried directly: `"0.00"` and `"-0.00"` map to `amountCents: 0, type: "income"`, `"abc"` maps to `NaN`, and `"1.005"` is silently rounded to 100. The core money parser, by contrast, rejects these (M1-U-1). `jobs/sync.ts` does not filter zero amounts, and `staged_transactions` has `CHECK (amount_cents > 0)`, so one $0.00 bank row (authorisation holds and verification charges are common) should fail the whole sync transaction on every run. The step from "maps to 0" to "the sync fails" was read from the code and the constraint; it was not run.
2. **Classic dashboard per-day average is understated** (M1 UI, M6 "`classic` reproduces the M1 dashboard"). The `this_month` preset resolves to the whole calendar month (`packages/core/src/dates.ts:142`), so on 2026-11-23 the Expenses card showed $28.40/day (85198¢ ÷ 30) where the M1 dashboard and `reports/summary` for month-to-date give $37.04 (÷ 23). M1 says the range defaults to "current month to date". M6-U-6 passes because it compares against `reports/summary` for the same full-month range. This deviation is not in ADR-0010 or the M6 implementation notes. Found in Chrome (CE-1).
3. **The server's "today" is the UTC date in several places** (CLAUDE.md: dates are calendar dates, never converted through a time zone). These are the agent system prompt (`core/agent/agent.ts:126`), the sync window (`core/jobs/sync.ts:45`), the default-account opening date (`services/ledger-accounts.ts:67`, `services/budgets.ts:48`) and SimpleFIN `posted` timestamps (`simplefin.ts:48`). The dashboard is not affected, because it sends the browser's local `today`. Effect: in the evening in the Americas, "last month" in chat, or a bank row's date, can be off by one day.
4. **M10 is marked implemented, but it is uncommitted** on `feat/m9-security`, together with M9 edits. The last commit, `feature: large working branch commit`, does not follow the conventional prefixes, and there is no PR listing acceptance tests (CLAUDE.md "Commits and pull requests").
5. **Numbering collisions in the docs:** two `ADR-0012` files (`0012-m7-ai-agent-choices.md`, `0012-signup-budget-compensation.md`) and two `devlog 0006` files. `check:repo` does not catch either.
6. **The version shown is `0.0.0`** (`/api/v1/health` and the footer read `apps/web/package.json`), while the root `package.json` is `0.1.0` (M2 footer and health version).
7. Minor UX: on the Accounts page, a transfer validation error ("Enter a positive amount", including for a three-decimal amount) appears at the top of the page, off-screen from the form. Also, the "Sign out everywhere" copy says "including this one", while the M9 endpoint purpose says "every other session". Check which is intended.

## Decisions

None. These are findings for the owner to triage.

## Agent mistakes and corrections

- The first ID-to-test grep ran under zsh, which does not split an unquoted `$ids`, so it reported 9 IDs and 0 missing. That looked like a pass. Rerun under `bash`, it gave 242 IDs and 52 "missing". Most of those were short-named IDs, cleared by hand in step 2.
- A local hook that guards environment files blocked some greps whose text contained that pattern. The checks were rewritten without the pattern; the scan for environment access outside the config module was left to the existing M2-U-3 test.

## Verification

Commands as above, all exit 0. Chrome checks CE-1 to CE-6 were run once, on 2026-11-23: CE-1 failed (finding 2); the rest passed. Not verified: the sync failing on a zero amount (inferred, see finding 1), the amd64 image, `docker/test/run.sh` (not run this session), and every manual test listed in the specs.

## Next

Triage the findings: fix 1 and 2 with failing tests first, decide whether 3 needs an ADR, and commit M10 as its own `feat(m10)` PR.
