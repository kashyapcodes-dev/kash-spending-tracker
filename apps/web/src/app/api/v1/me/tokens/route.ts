import { handle } from "@/server/handler";

export const GET = handle("listTokens", ({ actor, services }) =>
  services.tokens.list(actor),
);
export const POST = handle("createToken", ({ actor, services, body }) =>
  services.tokens.create(actor, body),
);
