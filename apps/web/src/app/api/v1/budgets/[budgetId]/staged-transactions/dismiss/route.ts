import { handle } from "@/server/handler";

export const POST = handle(
  "dismissStaged",
  ({ actor, services, params, body }) =>
    services.staging.dismiss(actor, params.budgetId, body.ids),
);
