import { SignInForm } from "@/components/auth-forms";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  return <SignInForm next={(await searchParams).next} />;
}
