import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateCategory",
  ({ actor, services, params, body }) =>
    services.categories.update(actor, params.budgetId, params.categoryId, body),
);
export const DELETE = handle(
  "deleteCategory",
  async ({ actor, services, params }) => {
    await services.categories.remove(actor, params.budgetId, params.categoryId);
    return null;
  },
);
