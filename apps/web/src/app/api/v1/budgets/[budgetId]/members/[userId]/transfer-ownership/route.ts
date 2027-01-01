import { handle } from "@/server/handler";

export const POST = handle(
  "transferOwnership",
  async ({ actor, services, params, body }) => ({
    items: await services.members.transferOwnership(
      actor,
      params.budgetId,
      params.userId,
      body,
    ),
  }),
);
