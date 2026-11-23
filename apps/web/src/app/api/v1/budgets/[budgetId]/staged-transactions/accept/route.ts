import { handle } from "@/server/handler";

export const POST = handle(
  "acceptStaged",
  ({ actor, services, params, body }) =>
    services.staging.accept(actor, params.budgetId, body.items),
);
