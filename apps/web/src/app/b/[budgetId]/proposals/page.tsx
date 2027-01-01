import { ProposalsView } from "@/components/proposals-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <ProposalsView budgetId={(await params).budgetId} />;
}
