import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateImportPreset",
  ({ actor, services, params, body }) =>
    services.staging.updatePreset(
      actor,
      params.budgetId,
      params.presetId,
      body,
    ),
);
export const DELETE = handle(
  "deleteImportPreset",
  async ({ actor, services, params }) => {
    await services.staging.deletePreset(
      actor,
      params.budgetId,
      params.presetId,
    );
    return null;
  },
);
