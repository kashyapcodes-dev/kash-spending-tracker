import { handle } from "@/server/handler";

export const POST = handle(
  "validateWidget",
  ({ actor, services, params, body }) =>
    services.widgets.validate(actor, params.budgetId, body.spec),
);
