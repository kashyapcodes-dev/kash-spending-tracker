import { handle } from "@/server/handler";

export const GET = handle(
  "listAccounts",
  async ({ actor, services, params, query }) => ({
    items: await services.accounts.list(actor, params.budgetId, query),
  }),
);
export const POST = handle(
  "createAccount",
  ({ actor, services, params, body }) =>
    services.accounts.create(actor, params.budgetId, body),
);
