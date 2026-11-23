import { handle } from "@/server/handler";

export const GET = handle("getDashboard", ({ actor, services, params }) =>
  services.dashboards.get(actor, params.budgetId, params.dashboardId),
);
export const PUT = handle(
  "replaceDashboard",
  ({ actor, services, params, body }) =>
    services.dashboards.replace(
      actor,
      params.budgetId,
      params.dashboardId,
      body,
    ),
);
export const DELETE = handle(
  "deleteDashboard",
  async ({ actor, services, params }) => {
    await services.dashboards.remove(
      actor,
      params.budgetId,
      params.dashboardId,
    );
    return null;
  },
);
