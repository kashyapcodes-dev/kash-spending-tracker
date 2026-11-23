import { getContainer } from "@/server/container";
import { handle } from "@/server/handler";

export const GET = handle("getConversation", ({ actor, params }) =>
  getContainer().agent.get(actor, params.budgetId, params.conversationId),
);
export const DELETE = handle(
  "deleteConversation",
  async ({ actor, params }) => {
    await getContainer().agent.remove(
      actor,
      params.budgetId,
      params.conversationId,
    );
    return null;
  },
);
