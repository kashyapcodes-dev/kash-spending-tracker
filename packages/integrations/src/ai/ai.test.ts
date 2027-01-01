import { describe, expect, it } from "vitest";
import {
  AiError,
  anthropicProvider,
  openaiProvider,
  type StreamEvent,
} from "./index";

const sse = (events: unknown[], done = false) =>
  new Response(
    events.map(e => `data: ${JSON.stringify(e)}\n\n`).join("") +
      (done ? "data: [DONE]\n\n" : ""),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
const collect = async (it: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};
const base = {
  system: "s",
  model: "m",
  tools: [{ name: "t", description: "d", inputSchema: { type: "object" } }],
  messages: [{ role: "user" as const, content: "hi" }],
};

describe("M7-U-1 Anthropic adapter", () => {
  it("streams text, assembles a tool call and reports usage", async () => {
    let sent: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- inspecting the request body
    const p = anthropicProvider({
      apiKey: "k",
      fetch: async (_u, init) => {
        sent = JSON.parse(String(init?.body));
        return sse([
          {
            type: "message_start",
            message: { usage: { input_tokens: 12, output_tokens: 1 } },
          },
          {
            type: "content_block_start",
            index: 0,
            content_block: { type: "text" },
          },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Hel" },
          },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "lo" },
          },
          { type: "content_block_stop", index: 0 },
          {
            type: "content_block_start",
            index: 1,
            content_block: { type: "tool_use", id: "tu1", name: "t" },
          },
          {
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: '{"a":' },
          },
          {
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: "1}" },
          },
          { type: "content_block_stop", index: 1 },
          { type: "message_delta", usage: { output_tokens: 20 } },
          { type: "message_stop" },
        ]);
      },
    });
    const ev = await collect(
      p.streamChat({
        ...base,
        messages: [
          { role: "user", content: "hi" },
          {
            role: "assistant",
            text: "",
            toolCalls: [{ id: "x", name: "t", input: {} }],
          },
          { role: "tool", toolCallId: "x", name: "t", content: "r1" },
          { role: "tool", toolCallId: "y", name: "t", content: "r2" },
        ],
      }),
    );
    expect(
      ev
        .filter(e => e.type === "text")
        .map(e => (e as { delta: string }).delta)
        .join(""),
    ).toBe("Hello");
    expect(ev.find(e => e.type === "tool_call")).toEqual({
      type: "tool_call",
      call: { id: "tu1", name: "t", input: { a: 1 } },
    });
    expect(ev.at(-1)).toEqual({
      type: "usage",
      inputTokens: 12,
      outputTokens: 20,
    });
    // Consecutive tool results are merged into one user turn.
    expect(sent.messages.at(-1).content).toHaveLength(2);
    expect(sent.tools[0].input_schema).toEqual({ type: "object" });
  });

  it.each([
    [401, "auth"],
    [429, "rate_limit"],
    [503, "unavailable"],
    [400, "bad_request"],
  ])("maps HTTP %i to %s without leaking the key", async (status, kind) => {
    const p = anthropicProvider({
      apiKey: "sk-secret",
      fetch: async () => new Response("{}", { status }),
    });
    const err = await collect(p.streamChat(base)).catch(e => e as AiError);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).kind).toBe(kind);
    expect((err as AiError).message).not.toContain("sk-secret");
  });
});

describe("M7-U-1 OpenAI-compatible adapter (also Ollama)", () => {
  it("streams text, assembles tool calls and reports usage", async () => {
    let url = "";
    let auth: string | null = null;
    const p = openaiProvider({
      apiKey: "k",
      baseUrl: "https://example.test/v1",
      fetch: async (u, init) => {
        url = String(u);
        auth = new Headers(init?.headers).get("authorization");
        return sse(
          [
            { choices: [{ delta: { content: "Hi" } }] },
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "c1",
                        function: { name: "t", arguments: '{"a"' },
                      },
                    ],
                  },
                },
              ],
            },
            {
              choices: [
                {
                  delta: {
                    tool_calls: [{ index: 0, function: { arguments: ":2}" } }],
                  },
                },
              ],
            },
            { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } },
          ],
          true,
        );
      },
    });
    const ev = await collect(p.streamChat(base));
    expect(url).toBe("https://example.test/v1/chat/completions");
    expect(auth).toBe("Bearer k");
    expect(ev[0]).toEqual({ type: "text", delta: "Hi" });
    expect(ev.find(e => e.type === "tool_call")).toEqual({
      type: "tool_call",
      call: { id: "c1", name: "t", input: { a: 2 } },
    });
    expect(ev.at(-1)).toEqual({
      type: "usage",
      inputTokens: 7,
      outputTokens: 3,
    });
  });

  it("an unreachable server is a typed error", async () => {
    const p = openaiProvider({
      id: "ollama",
      baseUrl: "http://localhost:1/v1",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    const err = await collect(p.streamChat(base)).catch(e => e as AiError);
    expect((err as AiError).kind).toBe("unavailable");
  });
});
