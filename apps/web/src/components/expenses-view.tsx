"use client";

import { TransactionsView } from "@/components/transactions-view";

export function ExpensesView({ budgetId }: { budgetId: string }) {
  return <TransactionsView budgetId={budgetId} kind="expense" />;
}
