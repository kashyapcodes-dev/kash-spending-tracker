import { httpError, sseData } from "./sse";
import {
  AiError,
  type ChatMessage,
  type ChatProvider,
  type ChatRequest,
  type StreamEvent,
} from "./types";

type Block = Record<string, unknown>;

/** Anthropic wants tool results as blocks of the next user turn; consecutive tool messages merge. */
function toWire(
  messages: ChatMessage[],
): { role: string; content: Block[] | string }[] {
  const out: { role: string; content: Block[] | string }[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      const content: Block[] = [];
      if (m.text) content.push({ type: "text", text: m.text });
      for (const c of m.toolCalls)
        content.push({
          type: "tool_use",
          id: c.id,
          name: c.name,
          input: c.input,
        });
      out.push({ role: "assistant", content });
    } else {
      const block: Block = {
        type: "tool_result",
        tool_use_id: m.toolCallId,
        content: m.content,
        ...(m.isError ? { is_error: true } : {}),
      };
      const last = out[out.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content))
        last.content.push(block);
      else out.push({ role: "user", content: [block] });
    }
  }
  return out;
}

export function anthropicProvider(opts: {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}): ChatProvider {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.baseUrl ?? "https://api.anthropic.com";
  return {
    id: "anthropic",
    async *streamChat(req: ChatRequest): AsyncGenerator<StreamEvent> {
      let res: Response;
      try {
        res = await doFetch(`${base}/v1/messages`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": opts.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: req.model,
            max_tokens: 4096,
            system: req.system,
            messages: toWire(req.messages),
            tools: req.tools.map(t => ({
              name: t.name,
              description: t.description,
              input_schema: t.inputSchema,
            })),
            stream: true,
          }),
          ...(req.signal ? { signal: req.signal } : {}),
        });
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw new AiError("unavailable", "Could not reach Anthropic");
      }
      if (!res.ok) throw httpError(res.status, "Anthropic");

      const tools = new Map<
        number,
        { id: string; name: string; json: string }
      >();
      let inputTokens = 0;
      let outputTokens = 0;
      for await (const data of sseData(res)) {
        let ev: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- vendor wire format
        try {
          ev = JSON.parse(data) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- vendor wire format
        } catch {
          continue;
        }
        switch (ev.type) {
          case "message_start":
            inputTokens = ev.message?.usage?.input_tokens ?? 0;
            outputTokens = ev.message?.usage?.output_tokens ?? 0;
            break;
          case "content_block_start":
            if (ev.content_block?.type === "tool_use")
              tools.set(ev.index, {
                id: ev.content_block.id,
                name: ev.content_block.name,
                json: "",
              });
            break;
          case "content_block_delta":
            if (ev.delta?.type === "text_delta")
              yield { type: "text", delta: ev.delta.text as string };
            else if (ev.delta?.type === "input_json_delta") {
              const t = tools.get(ev.index);
              if (t) t.json += ev.delta.partial_json as string;
            }
            break;
          case "content_block_stop": {
            const t = tools.get(ev.index);
            if (t) {
              let input: unknown = {};
              try {
                input = t.json ? JSON.parse(t.json) : {};
              } catch {
                input = { __invalidJson: true };
              }
              yield {
                type: "tool_call",
                call: { id: t.id, name: t.name, input },
              };
              tools.delete(ev.index);
            }
            break;
          }
          case "message_delta":
            outputTokens = ev.usage?.output_tokens ?? outputTokens;
            break;
          case "error":
            throw new AiError("unavailable", "Anthropic reported an error");
        }
      }
      yield { type: "usage", inputTokens, outputTokens };
    },
  };
}
