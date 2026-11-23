import { handle } from "@/server/handler";

export const POST = handle(
  "completeBankLink",
  ({ actor, services, params, body }) =>
    services.connections.completeLink(actor, params.budgetId, body),
);
