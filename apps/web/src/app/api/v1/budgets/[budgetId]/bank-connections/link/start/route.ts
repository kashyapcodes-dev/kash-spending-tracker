import { handle } from "@/server/handler";

export const POST = handle(
  "startBankLink",
  ({ actor, services, params, body }) =>
    services.connections.startLink(actor, params.budgetId, body.provider),
);
