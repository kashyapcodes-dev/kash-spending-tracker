# Devlog 0005: M5 import and bank sync

- **Date:** 2026-11-14
- **Milestone:** M5 (done after M6; see mistakes)
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not yet published

## Goal of the session

CSV import with mapping and presets, a review queue, Plaid and SimpleFIN sync through a job queue, encrypted tokens, `rotate-keys`.

## Prompts

1. The owner pointed out that M5 appeared to have been missed and should be handled ahead of M7.

## What happened

1. Contract, schema (migration `0004`), crypto, import engine, staging service, connection service, sync job, adapters, routes.
2. Tests: crypto, mapping, adapters, staging API, bank API, no-key instance, webhook, rotate-keys, authz matrix.
3. UI: import wizard with live preview, review queue with nav badge, bank connections in settings, source marker on transactions.
4. E2E `M5-E-1` to `E-4`.

## Decisions

[ADR-0011](../adr/0011-m5-import-and-bank-sync-choices.md).

## Agent mistakes and corrections

- **Skipped M5.** The agent went from M4 straight to M6/M7. The user noticed. Lesson: check the milestone list before choosing the next one.
- The sync job passed `pending` instead of `pendingAtBank` to the staging function, so bank-pending rows looked postable. Caught by `M5-API-10`.
- Tests used the shared fake bank whose queue is preloaded when `KASH_FAKE_BANK` is on; the first assertions saw extra rows.
- A test helper listed the review queue as the wrong user (404).
- `instrumentation.ts` pulled `pg` and `nodemailer` into the edge bundle and broke `next build`; the Node-only code moved to `instrumentation-node.ts`.
- E2E: global setup dropped the database after the server had started pg-boss in it. It now resets only the app schemas.
- Apostrophes normalise away in the duplicate matcher ("Trader Joe's" vs "Trader Joes"): documented, not fixed.

## Not verified

No live Plaid or SimpleFIN calls (`M5-M-1` not done); provider fixtures are hand-written from the docs; Plaid `development` base URL unconfirmed.
