import { SignUpForm } from "@/components/auth-forms";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; invite?: string }>;
}) {
  const { next, invite } = await searchParams;
  return <SignUpForm next={next} hasInvite={Boolean(invite)} />;
}
