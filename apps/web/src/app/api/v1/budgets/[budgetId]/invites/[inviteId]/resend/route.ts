import { handle } from "@/server/handler";

export const POST = handle("resendInvite", ({ actor, services, params }) =>
  services.invites.resend(actor, params.budgetId, params.inviteId),
);
