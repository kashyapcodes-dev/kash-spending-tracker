import { handle } from "@/server/handler";

export const GET = handle("me", async ({ actor, services, token }) => {
  const me = await services.budgets.me(actor);
  const only = token?.budgetIds;
  return only
    ? { ...me, budgets: me.budgets.filter(b => only.includes(b.id)) }
    : me;
});
