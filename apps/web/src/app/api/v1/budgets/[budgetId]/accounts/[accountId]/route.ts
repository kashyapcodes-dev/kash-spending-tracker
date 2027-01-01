import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateAccount",
  ({ actor, services, params, body }) =>
    services.accounts.update(actor, params.budgetId, params.accountId, body),
);
export const DELETE = handle(
  "deleteAccount",
  async ({ actor, services, params }) => {
    await services.accounts.remove(actor, params.budgetId, params.accountId);
    return null;
  },
);
