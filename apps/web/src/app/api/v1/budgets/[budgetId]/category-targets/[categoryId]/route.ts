import { handle } from "@/server/handler";

export const PUT = handle(
  "setCategoryTarget",
  ({ actor, services, params, body }) =>
    services.targets.set(
      actor,
      params.budgetId,
      params.categoryId,
      body.amountCents,
    ),
);
export const DELETE = handle(
  "deleteCategoryTarget",
  async ({ actor, services, params }) => {
    await services.targets.remove(actor, params.budgetId, params.categoryId);
    return null;
  },
);
