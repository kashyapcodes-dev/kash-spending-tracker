import { getContainer } from "@/server/container";
import { handle } from "@/server/handler";

export const GET = handle("aiStatus", async () =>
  getContainer().agent.status(),
);
