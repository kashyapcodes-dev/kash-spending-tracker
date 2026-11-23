import { handle } from "@/server/handler";

export const GET = handle("listStaged", ({ actor, services, params, query }) =>
  services.staging.list(actor, params.budgetId, query),
);
