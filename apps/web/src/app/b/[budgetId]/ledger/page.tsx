import { LedgerView } from "@/components/ledger-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <LedgerView budgetId={(await params).budgetId} />;
}
