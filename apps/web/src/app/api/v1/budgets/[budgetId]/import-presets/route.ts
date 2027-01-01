import { handle } from "@/server/handler";

export const GET = handle("listImportPresets", ({ actor, services, params }) =>
  services.staging.listPresets(actor, params.budgetId),
);
export const POST = handle(
  "createImportPreset",
  ({ actor, services, params, body }) =>
    services.staging.createPreset(actor, params.budgetId, body),
);
