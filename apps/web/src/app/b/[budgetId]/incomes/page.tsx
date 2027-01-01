import { IncomesView } from "@/components/incomes-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <IncomesView budgetId={(await params).budgetId} />;
}
