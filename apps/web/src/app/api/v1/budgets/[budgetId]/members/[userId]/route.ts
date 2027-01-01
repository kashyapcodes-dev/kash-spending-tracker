import { handle } from "@/server/handler";

export const PATCH = handle(
  "updateMember",
  ({ actor, services, params, body }) =>
    services.members.updateRole(actor, params.budgetId, params.userId, body),
);
export const DELETE = handle(
  "removeMember",
  async ({ actor, services, params }) => {
    await services.members.remove(actor, params.budgetId, params.userId);
    return null;
  },
);
