import { handle } from "@/server/handler";

export const GET = handle(
  "reportCompare",
  ({ actor, services, params, query }) =>
    services.reports.compare(actor, params.budgetId, query),
);
