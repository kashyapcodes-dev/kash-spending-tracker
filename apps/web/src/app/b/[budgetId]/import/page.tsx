import { ImportView } from "@/components/import-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <ImportView budgetId={(await params).budgetId} />;
}
