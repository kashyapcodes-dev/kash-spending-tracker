import { handle } from "@/server/handler";

export const DELETE = handle(
  "discardImportBatch",
  async ({ actor, services, params }) => {
    await services.staging.discardBatch(actor, params.budgetId, params.batchId);
    return null;
  },
);
