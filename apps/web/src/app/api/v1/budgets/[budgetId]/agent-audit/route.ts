import { handle } from "@/server/handler";

export const GET = handle(
  "listAgentAudit",
  ({ actor, services, params, query }) =>
    services.audit.list(actor, params.budgetId, query),
);
