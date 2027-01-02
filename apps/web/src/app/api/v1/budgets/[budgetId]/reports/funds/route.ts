import { handle } from "@/server/handler";

export const GET = handle("reportFunds", ({ actor, services, params, query }) =>
  services.reports.funds(actor, params.budgetId, query),
);
