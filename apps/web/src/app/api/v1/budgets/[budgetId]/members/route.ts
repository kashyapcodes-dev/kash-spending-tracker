import { handle } from "@/server/handler";

export const GET = handle(
  "listMembers",
  async ({ actor, services, params }) => ({
    items: await services.members.list(actor, params.budgetId),
  }),
);
