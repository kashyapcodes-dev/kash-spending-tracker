import { BudgetShell } from "@/components/budget-shell";
import { requireActor, requireBudget } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function BudgetLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ budgetId: string }>;
}) {
  const { budgetId } = await params;
  const actor = await requireActor();
  await requireBudget(actor, budgetId);
  return <BudgetShell budgetId={budgetId}>{children}</BudgetShell>;
}
