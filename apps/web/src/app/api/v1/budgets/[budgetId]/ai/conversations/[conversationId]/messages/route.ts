import type { AgentEvent } from "@kash/contract";
import { getContainer } from "@/server/container";
import { handle } from "@/server/handler";

/** Server-sent events: one JSON AgentEvent per `data:` line. */
function sse(events: AsyncGenerator<AgentEvent>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (done) return controller.close();
        controller.enqueue(enc.encode(`data: ${JSON.stringify(value)}\n\n`));
      } catch {
        controller.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ type: "error", message: "The assistant failed" })}\n\n`,
          ),
        );
        controller.close();
      }
    },
    async cancel() {
      await events.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

export const POST = handle(
  "sendMessage",
  async ({ actor, params, body, request }) =>
    sse(
      await getContainer().agent.send(
        actor,
        params.budgetId,
        params.conversationId,
        body.content,
        request.signal,
      ),
    ),
);
