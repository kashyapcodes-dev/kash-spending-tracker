import { CompareView } from "@/components/compare-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <CompareView budgetId={(await params).budgetId} />;
}
