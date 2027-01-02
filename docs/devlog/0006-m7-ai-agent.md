# Devlog 0006: M7 AI agent

- **Date:** 2026-11-14
- **Milestone:** M7
- **Agent and model:** Claude Code, Claude Sonnet 5.5
- **Episode:** not yet published

## Goal of the session

The product agent: chat with tools over the budget, proposals a person approves, widget generation, personal access tokens and an MCP server, with no way for the agent to write directly.

## Prompts

1. The owner pointed out that M5 appeared to have been missed and should be handled ahead of M7.
2. The owner then agreed to proceed with M7.

## What happened

1. Contract (ai.ts, 15 endpoints), schema (migration `0003`), audit log, tokens.
2. Core: proposal service (validate, server-computed preview, approve in one transaction as the approver, subset, reject, expire), the tool registry, the loop and conversations.
3. Providers: Anthropic and OpenAI-compatible adapters (Ollama through the latter) tested against hand-written SSE fixtures; a scripted fake.
4. Token auth and scope limits in the one request wrapper; SSE route.
5. UI: chat panel with streaming, tool lines, proposal and widget cards, proposals page and badge, access tokens, agent activity.
6. MCP server and its tests; M7 e2e `E-1` to `E-7`.

## Decisions

[ADR-0012](../adr/0012-m7-ai-agent-choices.md).

## Agent mistakes and corrections

- **Parked M7 work for a whole milestone.** M7 was started, parked when M5 turned out to be skipped, and resumed here.
- The stale-data check compared JSON strings; Postgres `jsonb` reorders keys, so every approval failed with `409`. Caught by `M7-U-4`. Fixed with a key-sorted comparison.
- A scripted model turn left over from one test leaked into the next; tests now clear the script before each chat.
- A scripted answer for "coffee purchases" searched for the word coffee while the transactions were named "Blue Bottle". The e2e caught it.
- A Prettier pass rewrote a line the next scripted edit was matching on, so a replace silently did nothing (twice). Verify replaces with grep.
- The nine-entry mobile bottom nav overflowed the screen and an existing mobile test caught it.
- `M6-E-3` is flaky under heavy parallel load (it passes serially); not caused by M7 but not fixed.
- Where the building agent tried to give the product agent more power than the spec allows: it did not try. The structural test that scans the tool registry for mutating service calls was written first and is the guard.

## Not verified

No real provider was called (M7-M-1) and no desktop MCP client was connected (M7-M-2); adapters are tested against fixtures written from the vendors' documentation, not recordings.
