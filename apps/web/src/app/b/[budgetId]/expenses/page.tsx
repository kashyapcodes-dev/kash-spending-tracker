import { ExpensesView } from "@/components/expenses-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <ExpensesView budgetId={(await params).budgetId} />;
}
