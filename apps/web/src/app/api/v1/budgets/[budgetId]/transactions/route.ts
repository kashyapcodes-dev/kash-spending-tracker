import { handle } from "@/server/handler";

export const GET = handle(
  "listTransactions",
  ({ actor, services, params, query }) =>
    services.transactions.list(actor, params.budgetId, query),
);
export const POST = handle(
  "createTransactions",
  async ({ actor, services, params, body }) => ({
    items: await services.transactions.createMany(
      actor,
      params.budgetId,
      body.items,
    ),
  }),
);
