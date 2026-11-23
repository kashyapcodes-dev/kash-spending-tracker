import { handle } from "@/server/handler";

export const POST = handle(
  "queryWidgets",
  ({ actor, services, params, body }) =>
    services.widgets.query(actor, params.budgetId, body),
);
