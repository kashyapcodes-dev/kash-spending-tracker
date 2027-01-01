"use client";

import { TransactionsView } from "@/components/transactions-view";

export function IncomesView({ budgetId }: { budgetId: string }) {
  return <TransactionsView budgetId={budgetId} kind="income" />;
}
