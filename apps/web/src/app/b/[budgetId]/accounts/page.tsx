import { AccountsView } from "@/components/accounts-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <AccountsView budgetId={(await params).budgetId} />;
}
