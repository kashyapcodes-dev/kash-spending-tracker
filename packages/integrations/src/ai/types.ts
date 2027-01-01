/** Provider-neutral chat types (M7). Adapters translate to and from each vendor's wire format. */
export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | {
      role: "tool";
      toolCallId: string;
      name: string;
      content: string;
      isError?: boolean;
    };

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolDef[];
  model: string;
  signal?: AbortSignal;
}

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "usage"; inputTokens: number; outputTokens: number };

export interface ChatProvider {
  readonly id: "anthropic" | "openai" | "ollama" | "fake";
  streamChat(req: ChatRequest): AsyncIterable<StreamEvent>;
}

/** What went wrong, in terms the app can act on. The message never contains a key. */
export class AiError extends Error {
  constructor(
    readonly kind: "auth" | "rate_limit" | "unavailable" | "bad_request",
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export const DEFAULT_MODELS: Partial<Record<ChatProvider["id"], string>> = {
  anthropic: "claude-sonnet-5-5",
};
