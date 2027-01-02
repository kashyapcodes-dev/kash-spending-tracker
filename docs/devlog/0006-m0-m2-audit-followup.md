# Devlog 0006: M0 to M2 audit follow-up

- **Date:** 2026-11-14
- **Milestone:** M0, M1, M2
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not yet published

## Goal of the session

Close the gaps an audit found in M0 to M2. CI and seed data were left to the owner.

## Prompts

1. The owner asked for a report-only review of the milestones so far, looking for missing features and oversights.
2. The owner asked for the M0 to M2 gaps in that report to be fixed, keeping the CI server and seed data to handle personally later.

## What happened

1. `M2-DOC-2` had no check: `check:repo` now compares the quick start in `docs/self-hosting.md` with `docker/test/run.sh` (copy of `.env.example`, `docker compose -f docker/compose.yml up -d --wait`). Shown to fail by changing the doc.
2. SMTP delivery had no test: `apps/web/test/smtp.test.ts` runs the real nodemailer against a tiny in-process SMTP server and asserts sender, recipient, credentials, subject and link for reset and invite mail, and that an unreachable server rejects.
3. `M1-API-1`: a failed budget insert at signup now removes the user ([ADR-0012](../adr/0012-signup-budget-compensation.md)). Shown to fail without the fix.
4. Spec text brought in line: M0 CI line, M1 status (SMTP landed in M2).

## Decisions

[ADR-0012](../adr/0012-signup-budget-compensation.md).

## Agent mistakes and corrections

- The first `M2-DOC-2` check looked for a literal `docker compose ... up -d --wait` in the test script, which wraps compose in a shell function. The check failed on a correct repo; the pattern was loosened to the function's definition.
- The audit said signup was "not atomic" as a known gap; reading Better Auth showed it cannot be made atomic through hooks, so the fix is compensation, not a transaction.

## Not done

Not changed: per-process rate limits (CI and replicas are the owner's call), CI's first run, seed-time e2e, the amd64 image run, a clean-machine timing, SMTP against a real provider, accessibility passes.
