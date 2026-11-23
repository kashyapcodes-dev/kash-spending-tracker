import { handle } from "@/server/handler";

export const GET = handle(
  "listCategoryTargets",
  async ({ actor, services, params }) => ({
    items: await services.targets.list(actor, params.budgetId),
  }),
);
