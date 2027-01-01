import { handle } from "@/server/handler";

export const GET = handle(
  "listCategories",
  async ({ actor, services, params, query }) => ({
    items: await services.categories.list(actor, params.budgetId, query),
  }),
);
export const POST = handle(
  "createCategory",
  ({ actor, services, params, body }) =>
    services.categories.create(actor, params.budgetId, body),
);
