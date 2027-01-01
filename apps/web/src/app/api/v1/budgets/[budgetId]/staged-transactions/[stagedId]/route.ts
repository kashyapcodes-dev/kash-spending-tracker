import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateStaged",
  ({ actor, services, params, body }) =>
    services.staging.update(actor, params.budgetId, params.stagedId, body),
);
