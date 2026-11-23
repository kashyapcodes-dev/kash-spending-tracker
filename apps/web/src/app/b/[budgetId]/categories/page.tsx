import { CategoriesView } from "@/components/categories-view";

export default async function Page({
  params,
}: {
  params: Promise<{ budgetId: string }>;
}) {
  return <CategoriesView budgetId={(await params).budgetId} />;
}
