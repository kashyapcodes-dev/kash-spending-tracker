import { handle } from "@/server/handler";

export const GET = handle(
  "reportLedger",
  ({ actor, services, params, query }) =>
    services.reports.ledger(actor, params.budgetId, query),
);
