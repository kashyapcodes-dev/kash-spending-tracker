# Devlog 0015: Review refresh and self-hosting troubleshooting

- **Date:** 2027-01-02
- **Milestone:** M5, M9
- **Agent and model:** Claude Code, Claude Sonnet 5.6
- **Episode:** not published

## Goal of the session

Fix the flaky `M5-E-3` test (issue 37) and document two self-hosting failures (issue 31).

## Prompts

The agent was asked to reproduce the flake, fix its root cause (preferring what is right for users), and add the two troubleshooting entries after checking that the SQL and commands they point to are correct.

## What happened

Delaying the sync job by 8 s reproduced the flake: Review loaded once and never saw rows staged afterwards. The page now rechecks the queue every 5 s while visible. Review of that change showed that new rows could move the ones on screen, or be taken by "Accept all without duplicates" unseen, so while the queue shows rows, later ones wait behind a "Show N new rows" button.

For issue 31, the existing adopt-roles SQL was run on a throwaway Postgres 17 set up like a pre-roles volume. It failed: `REASSIGN OWNED` is refused for the bootstrap account, `pgboss` already existed, and `kash_app` got no table rights because migration 0005 does not run twice. The section was rewritten and re-run on the same setup, and two troubleshooting entries were added.

## Decisions

Poll on the client rather than push or track sync status: one small read per 5 s per visible Review tab, and it also covers scheduled syncs and imports from another tab. No ADR.

## Agent mistakes and corrections

- Repeat runs still failed after the UI fix. The app's fake bank scripted its rows into a queue consumed once per server process, so any repeat or CI retry synced nothing. It now answers every first sync.
- A temporary delay injected for reproduction was left in place and injected a second time, which produced 16 s jobs and five false failures. Found by noticing the job duration in `pgboss.job`.

- The first troubleshooting entry named only `kash_app`. On a current image the migration connects first, so the error names `kash_migrator`. Caught in review and confirmed against a throwaway cluster.

## Verification

The new SQL: all tables owned by `kash_migrator` and readable and writable by `kash_app`, pg-boss starts as `kash_jobs`, a later schema change applies as `kash_migrator`. Not verified: the `docker compose` commands themselves (no Docker in this session), and the older-image diagnosis behind the `permission denied for database kash` entry, which comes from the issue.

The two rollback messages and their fixes under the SQL were reproduced on a throwaway Postgres 17 cluster.

The second review passed with all checks and 79 end-to-end tests, and the import spec passed 25 repeated runs.

## Next

Startup detection of missing roles (optional in issue 31) was not built. Left from review as minor: the nav Review badge does not update when rows arrive by polling; a row already shown can still gain a transfer note or be dropped by a poll; with a queue longer than one page, older rows loaded after accepting are held and labelled new; the SQL notes do not say that the revoke also affects custom roles.
