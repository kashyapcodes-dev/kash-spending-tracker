import { handle } from "@/server/handler";

export const GET = handle("listBudgets", async ({ actor, services, token }) => {
  const items = await services.budgets.list(actor);
  const only = token?.budgetIds;
  return { items: only ? items.filter(b => only.includes(b.id)) : items };
});
export const POST = handle("createBudget", ({ actor, services, body }) =>
  services.budgets.create(actor, body),
);
