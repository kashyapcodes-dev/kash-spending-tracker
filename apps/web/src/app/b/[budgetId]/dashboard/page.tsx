import { DashboardView } from "@/components/dashboard-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <DashboardView budgetId={(await params).budgetId} />;
}
