import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateBankConnection",
  ({ actor, services, params, body }) =>
    services.connections.update(
      actor,
      params.budgetId,
      params.connectionId,
      body,
    ),
);
export const DELETE = handle(
  "deleteBankConnection",
  async ({ actor, services, params }) => {
    await services.connections.remove(
      actor,
      params.budgetId,
      params.connectionId,
    );
    return null;
  },
);
