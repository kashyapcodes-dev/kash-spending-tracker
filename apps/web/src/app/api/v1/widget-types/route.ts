import { widgetTypeInfo } from "@kash/core";
import { handle } from "@/server/handler";

export const GET = handle("widgetTypes", async () => ({
  items: widgetTypeInfo(),
}));
