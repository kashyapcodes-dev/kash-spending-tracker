import { dashboardTemplates } from "@kash/contract";
import { handle } from "@/server/handler";

export const GET = handle("listDashboardTemplates", async () => ({
  items: dashboardTemplates,
}));
