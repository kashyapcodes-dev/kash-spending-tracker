import { handle } from "@/server/handler";

export const GET = handle("bankProviders", async ({ services }) =>
  services.connections.providers(),
);
