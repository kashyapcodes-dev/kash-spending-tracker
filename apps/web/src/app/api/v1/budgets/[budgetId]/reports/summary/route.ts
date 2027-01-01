import { handle } from "@/server/handler";

export const GET = handle(
  "reportSummary",
  ({ actor, services, params, query }) =>
    services.reports.summary(actor, params.budgetId, query),
);
