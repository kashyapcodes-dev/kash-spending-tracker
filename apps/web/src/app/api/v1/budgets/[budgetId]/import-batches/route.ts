import { handle } from "@/server/handler";

export const GET = handle("listImportBatches", ({ actor, services, params }) =>
  services.staging.listBatches(actor, params.budgetId),
);
