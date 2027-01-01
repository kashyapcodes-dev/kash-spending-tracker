import { handle } from "@/server/handler";

export const GET = handle("previewInvite", ({ services, params }) =>
  services.invites.preview(params.token),
);
