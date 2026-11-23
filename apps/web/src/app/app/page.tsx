import { redirect } from "next/navigation";
import { getContainer } from "@/server/container";
import { requireActor } from "@/server/session";

// Entry point after sign in: go to the dashboard of the user's first budget.
export const dynamic = "force-dynamic";

export default async function AppEntry({
  searchParams,
}: {
  searchParams: Promise<{ quickadd?: string }>;
}) {
  const actor = await requireActor();
  const me = await getContainer().services.budgets.me(actor);
  const first = me.budgets[0];
  if (!first) throw new Error("user has no budget");
  // The manifest shortcut "Add expense" lands here with ?quickadd=1.
  const quick = (await searchParams).quickadd === "1" ? "?quickadd=1" : "";
  redirect(`/b/${first.id}/dashboard${quick}`);
}
