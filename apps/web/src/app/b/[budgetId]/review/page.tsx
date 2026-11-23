import { ReviewView } from "@/components/review-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <ReviewView budgetId={(await params).budgetId} />;
}
