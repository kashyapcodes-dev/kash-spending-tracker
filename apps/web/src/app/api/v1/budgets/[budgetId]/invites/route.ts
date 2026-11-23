import { handle } from "@/server/handler";

export const GET = handle(
  "listInvites",
  async ({ actor, services, params }) => ({
    items: await services.invites.list(actor, params.budgetId),
  }),
);
export const POST = handle(
  "createInvite",
  ({ actor, services, params, body }) =>
    services.invites.create(actor, params.budgetId, body),
);
