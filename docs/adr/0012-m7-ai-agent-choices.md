# ADR-0012: M7 AI agent choices

- **Status:** Accepted
- **Date:** 2026-11-14
- **Milestone:** M7

## Context

[M7](../specs/M7/SPEC.md) leaves the provider layer, token storage and several mechanics to implementation time. This ADR extends [ADR-0001](0001-foundational-decisions.md), [ADR-0003](0003-widget-query-dsl.md) and [ADR-0005](0005-encryption-at-rest.md) and reopens nothing.

## Decision

- **Providers:** two thin `fetch` adapters in `packages/integrations/src/ai`, no vendor SDK. `anthropic` speaks the Messages API; `openai` speaks chat completions. **Ollama reuses the OpenAI adapter** against its OpenAI-compatible `/v1` endpoint. A scripted `FakeProvider` is used by every test and by `AI_PROVIDER=fake` (e2e only). Adapters map failures to a typed `AiError` (`auth`, `rate_limit`, `unavailable`, `bad_request`) and never echo a key or a response body.
- **Default model:** Anthropic defaults to `claude-sonnet-5-5`. OpenAI and Ollama have no default: `AI_MODEL` selects one (with no model the AI is treated as not configured).
- **Tokens:** our own `api_tokens` table, not Better Auth's API-key plugin: we need per-budget limits, two scopes and a hard "never approves" rule enforced in one place. Only the SHA-256 is stored; the raw token is shown once.
- **Token enforcement** lives in `handle()` (apps/web/src/server/handler.ts), so no route can forget it: reads (`GET`), the widget query and validate POSTs and, for `read_propose`, proposal creation are allowed; everything else, and any path under members, invites, bank connections, the audit log, chat or `/me/tokens`, is `403`. A budget-limited token sees other budgets as `404`; `me` and `listBudgets` are filtered. The membership check still runs on every request.
- **Proposals:** operations are validated by the closed zod union; the preview is computed by the server and stored with a snapshot of each target's fields. Approval re-reads those fields in the approving transaction and answers `409` (proposal marked `failed`, nothing applied) if they differ. Operations run through `createServices(tx)` as the approver, so each is re-authorised. Staged-queue operations (`staged.accept`, `staged.dismiss`) are included now that M5 exists.
- **Agent loop:** 12 tool calls per message, a 90 s deadline, results over 20 000 characters truncated with a note. Tool inputs are strict schemas, so an invented `budgetId` is rejected. There is no write tool; a structural test scans the registry.
- **Streaming:** `POST .../messages` answers `text/event-stream`, one JSON `AgentEvent` per `data:` line. `handle()` lets a handler return a `Response` for this.
- **Usage hook:** `UsageHook.check` before and `record` after every model request. The self-host implementation enforces `AI_DAILY_MESSAGE_LIMIT` (counted from stored user messages) on the first request of a message only.
- **Expiry:** an hourly pg-boss job (`agent-proposals-expire`) marks seven-day-old pending proposals `expired`; approval also refuses an expired proposal.
- **MCP:** `apps/mcp` uses `@modelcontextprotocol/sdk` with stdio and stateless streamable HTTP, calls only `@kash/api-client`, and has no tool that approves or rejects.
- **Markdown:** model output renders through a small React renderer (paragraphs, lists, bold, inline code). Links and images are printed as text, so nothing can load a remote resource.

## Consequences

Ollama models without OpenAI-style tool calling will not work. A real-model session (M7-M-1) is still manual. The mobile bottom navigation now scrolls horizontally because it has nine entries.
