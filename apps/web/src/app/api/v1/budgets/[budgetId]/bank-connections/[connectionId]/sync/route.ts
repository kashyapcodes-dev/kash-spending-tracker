import { handle } from "@/server/handler";

export const POST = handle(
  "syncBankConnection",
  ({ actor, services, params }) =>
    services.connections.syncNow(actor, params.budgetId, params.connectionId),
);
