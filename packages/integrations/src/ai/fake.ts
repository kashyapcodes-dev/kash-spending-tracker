import type { ChatProvider, ChatRequest, StreamEvent } from "./types";

/** One scripted model turn: text and/or tool calls, or a function that decides from the request. */
export type FakeTurn =
  StreamEvent[] | ((req: ChatRequest, turn: number) => StreamEvent[]);

/** A scripted model for tests and the e2e server (`AI_PROVIDER=fake`). Never touches the network. */
export class FakeProvider implements ChatProvider {
  readonly id = "fake" as const;
  requests: ChatRequest[] = [];
  /** Turns consumed in order; when empty the model just answers "OK". */
  script: FakeTurn[] = [];
  constructor(
    private fallback?: (req: ChatRequest, turn: number) => StreamEvent[],
  ) {}

  async *streamChat(req: ChatRequest): AsyncGenerator<StreamEvent> {
    this.requests.push(req);
    const turn = this.script.shift();
    const events =
      typeof turn === "function"
        ? turn(req, this.requests.length)
        : (turn ??
          this.fallback?.(req, this.requests.length) ?? [
            { type: "text", delta: "OK" },
          ]);
    for (const e of events) yield e;
    if (!events.some(e => e.type === "usage"))
      yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

export const say = (text: string): StreamEvent[] => [
  { type: "text", delta: text },
];
export const callTool = (
  id: string,
  name: string,
  input: unknown,
): StreamEvent[] => [{ type: "tool_call", call: { id, name, input } }];
