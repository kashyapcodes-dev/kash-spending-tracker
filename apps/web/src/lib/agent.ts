import { agentEventSchema, type AgentEvent } from "@kash/contract";

/** POST a message and hand each server-sent event to `onEvent` as it arrives. */
export async function streamMessage(
  budgetId: string,
  conversationId: string,
  content: string,
  onEvent: (e: AgentEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(
    `/api/v1/budgets/${budgetId}/ai/conversations/${conversationId}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
      credentials: "same-origin",
      signal,
    },
  );
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(j?.error?.message ?? "The assistant is not available");
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    let i: number;
    while ((i = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = block.replace(/^data: /, "");
      try {
        const ev = agentEventSchema.safeParse(JSON.parse(data));
        if (ev.success) onEvent(ev.data);
      } catch {
        /* ignore a malformed event */
      }
    }
    if (done) break;
  }
}
