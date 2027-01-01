import { handle } from "@/server/handler";

export const GET = handle("getTransaction", ({ actor, services, params }) =>
  services.transactions.get(actor, params.budgetId, params.transactionId),
);
export const PATCH = handle(
  "updateTransaction",
  ({ actor, services, params, body }) =>
    services.transactions.update(
      actor,
      params.budgetId,
      params.transactionId,
      body,
    ),
);
export const DELETE = handle(
  "deleteTransaction",
  async ({ actor, services, params }) => {
    await services.transactions.remove(
      actor,
      params.budgetId,
      params.transactionId,
    );
    return null;
  },
);
