import { handle } from "@/server/handler";

export const DELETE = handle(
  "revokeInvite",
  async ({ actor, services, params }) => {
    await services.invites.revoke(actor, params.budgetId, params.inviteId);
    return null;
  },
);
