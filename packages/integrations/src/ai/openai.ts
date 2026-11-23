import { httpError, sseData } from "./sse";
import {
  AiError,
  type ChatMessage,
  type ChatProvider,
  type ChatRequest,
  type StreamEvent,
} from "./types";

function toWire(
  system: string,
  messages: ChatMessage[],
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant")
      out.push({
        role: "assistant",
        content: m.text || null,
        ...(m.toolCalls.length > 0
          ? {
              tool_calls: m.toolCalls.map(c => ({
                id: c.id,
                type: "function",
                function: { name: c.name, arguments: JSON.stringify(c.input) },
              })),
            }
          : {}),
      });
    else
      out.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
      });
  }
  return out;
}

/** OpenAI chat completions. Ollama serves the same API under `/v1`, so it reuses this adapter. */
export function openaiProvider(opts: {
  id?: "openai" | "ollama";
  apiKey?: string;
  baseUrl: string;
  fetch?: typeof fetch;
}): ChatProvider {
  const doFetch = opts.fetch ?? fetch;
  const id = opts.id ?? "openai";
  const name = id === "ollama" ? "Ollama" : "OpenAI";
  return {
    id,
    async *streamChat(req: ChatRequest): AsyncGenerator<StreamEvent> {
      let res: Response;
      try {
        res = await doFetch(`${opts.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: req.model,
            messages: toWire(req.system, req.messages),
            tools: req.tools.map(t => ({
              type: "function",
              function: {
                name: t.name,
                description: t.description,
                parameters: t.inputSchema,
              },
            })),
            stream: true,
            stream_options: { include_usage: true },
          }),
          ...(req.signal ? { signal: req.signal } : {}),
        });
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw new AiError("unavailable", `Could not reach ${name}`);
      }
      if (!res.ok) throw httpError(res.status, name);

      const calls = new Map<
        number,
        { id: string; name: string; args: string }
      >();
      let inputTokens = 0;
      let outputTokens = 0;
      for await (const data of sseData(res)) {
        if (data === "[DONE]") break;
        let ev: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- vendor wire format
        try {
          ev = JSON.parse(data) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- vendor wire format
        } catch {
          continue;
        }
        if (ev.usage) {
          inputTokens = ev.usage.prompt_tokens ?? 0;
          outputTokens = ev.usage.completion_tokens ?? 0;
        }
        const delta = ev.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content)
          yield { type: "text", delta: delta.content };
        for (const tc of delta.tool_calls ?? []) {
          const cur = calls.get(tc.index) ?? { id: "", name: "", args: "" };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name = tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(tc.index, cur);
        }
      }
      for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
        let input: unknown = {};
        try {
          input = c.args ? JSON.parse(c.args) : {};
        } catch {
          input = { __invalidJson: true };
        }
        yield {
          type: "tool_call",
          call: { id: c.id || `call_${i}`, name: c.name, input },
        };
      }
      yield { type: "usage", inputTokens, outputTokens };
    },
  };
}
