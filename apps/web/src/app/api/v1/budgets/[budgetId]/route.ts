import { handle } from "@/server/handler";

export const GET = handle("getBudget", ({ actor, services, params }) =>
  services.budgets.get(actor, params.budgetId),
);
export const PATCH = handle(
  "updateBudget",
  ({ actor, services, params, body }) =>
    services.budgets.update(actor, params.budgetId, body),
);
export const DELETE = handle(
  "deleteBudget",
  async ({ actor, services, params }) => {
    await services.budgets.remove(actor, params.budgetId);
    return null;
  },
);
