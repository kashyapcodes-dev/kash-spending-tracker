import { handle } from "@/server/handler";

export const POST = handle("acceptInvite", ({ actor, services, params }) =>
  services.invites.accept(actor, params.token),
);
