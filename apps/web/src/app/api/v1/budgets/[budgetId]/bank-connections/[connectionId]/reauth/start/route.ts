import { handle } from "@/server/handler";

export const POST = handle("startBankReauth", ({ actor, services, params }) =>
  services.connections.startReauth(actor, params.budgetId, params.connectionId),
);
