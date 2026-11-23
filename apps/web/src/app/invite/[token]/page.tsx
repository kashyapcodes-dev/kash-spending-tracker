import { InviteView } from "@/components/invite-view";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return <InviteView token={(await params).token} />;
}
