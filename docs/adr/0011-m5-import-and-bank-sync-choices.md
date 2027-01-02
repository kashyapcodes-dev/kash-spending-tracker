# ADR-0011: M5 import and bank sync choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M5

## Context

[M5](../specs/M5/SPEC.md) leaves implementation details open. This extends [ADR-0004](0004-background-jobs.md) and [ADR-0005](0005-encryption-at-rest.md) and reopens nothing.

## Decision

- **Provider adapters** for Plaid and SimpleFIN are small hand-written `fetch` clients behind one `BankSyncProvider` interface in `packages/integrations`. No vendor SDKs. A `FakeBank` implements the same interface for tests and for `KASH_FAKE_BANK`.
- **One staging table** serves CSV and bank sync. `stageRows` skips exact matches by `(source, external_id)`, refreshes rows still pending, and flags likely duplicates (same type and amount, date within 3 days, matching name) against transactions or other pending rows. A staged-vs-staged match is kept in `raw.duplicateStagedId`.
- **A transaction modified at the bank after it was accepted** is staged again as a likely duplicate of the accepted one (`raw.modifiedOf`); the accepted row is never edited by a sync.
- **Removals** at the bank dismiss pending staged rows only.
- **Queue:** pg-boss v12. Queue `bank-sync` (exclusive, `singletonKey` = connection id) and `bank-sync-all` (sweep on `BANK_SYNC_CRON`). `WORKER_MODE` is `inline` (started from `instrumentation.ts`, Node runtime only), `separate` or `off`.
- **Sync now** is limited to one call per connection per 5 minutes by an in-memory limiter (per process; acceptable for a single-node self-host).
- **Secrets:** `v1.<keyId>.<iv>.<ct>.<tag>`, AES-256-GCM, HKDF key per purpose, AAD `bank_connections:secret_encrypted:<id>`. `pnpm kash rotate-keys` re-encrypts to the current key.
- **Plaid Link** is loaded from Plaid only when the owner clicks Connect.
- The M1 `/imports/csv/preview` endpoint is kept.
- The e2e database is no longer dropped by global setup (servers start first and pg-boss owns a schema in it); only the app schemas are reset.

## Consequences

Known limit: the name matcher normalises apostrophes away, so "Trader Joe's #123" does not match "Trader Joes".
