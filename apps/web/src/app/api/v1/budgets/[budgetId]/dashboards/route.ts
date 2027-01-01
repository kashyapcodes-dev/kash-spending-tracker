import { handle } from "@/server/handler";

export const GET = handle(
  "listDashboards",
  async ({ actor, services, params }) => ({
    items: await services.dashboards.list(actor, params.budgetId),
  }),
);
export const POST = handle(
  "createDashboard",
  ({ actor, services, params, body }) =>
    services.dashboards.create(actor, params.budgetId, body),
);
