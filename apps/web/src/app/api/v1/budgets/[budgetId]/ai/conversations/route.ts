import { getContainer } from "@/server/container";
import { handle } from "@/server/handler";

export const GET = handle("listConversations", ({ actor, params }) =>
  getContainer().agent.list(actor, params.budgetId),
);
export const POST = handle("createConversation", ({ actor, params }) =>
  getContainer().agent.create(actor, params.budgetId),
);
