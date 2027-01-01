import { handle } from "@/server/handler";

export const DELETE = handle(
  "deleteToken",
  async ({ actor, services, params }) => {
    await services.tokens.revoke(actor, params.tokenId);
    return null;
  },
);
