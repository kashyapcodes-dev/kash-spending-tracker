import { handle } from "@/server/handler";

export const GET = handle(
  "listBankConnections",
  ({ actor, services, params }) =>
    services.connections.list(actor, params.budgetId),
);
