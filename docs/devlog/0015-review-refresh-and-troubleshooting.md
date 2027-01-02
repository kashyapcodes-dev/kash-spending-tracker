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

Delaying the sync job by 8 s reproduced the flake: Review loaded once and never saw rows staged afterwards. The page now rechecks the queue every 5 s while visible.

## Decisions

Poll on the client rather than push or track sync status: one small read per 5 s per visible Review tab, and it also covers scheduled syncs and imports from another tab. No ADR.

## Agent mistakes and corrections

- Repeat runs still failed after the UI fix. The app's fake bank scripted its rows into a queue consumed once per server process, so any repeat or CI retry synced nothing. It now answers every first sync.
- A temporary delay injected for reproduction was left in place and injected a second time, which produced 16 s jobs and five false failures. Found by noticing the job duration in `pgboss.job`.
