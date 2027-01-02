"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Budget } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { ErrorText, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { clearOfflineData, useCachedAt, useOnline } from "@/lib/pwa";
import { QuickAdd } from "@/components/quick-add";
import { ChatPanel } from "@/components/chat-panel";
import { STAGED_CHANGED } from "@/lib/pwa";
import { useBudget, useLoad } from "@/components/use-budget";

const NAV = [
  ["dashboard", "Dashboard"],
  ["ledger", "Ledger"],
  ["expenses", "Expenses"],
  ["incomes", "Incomes"],
  ["accounts", "Accounts"],
  ["categories", "Categories"],
  ["import", "Import"],
  ["review", "Review"],
  ["proposals", "Proposals"],
  ["compare", "Compare"],
  ["settings", "Members"],
] as const;

export function BudgetShell({
  budgetId,
  children,
}: {
  budgetId: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const { budget, canWrite, currency } = useBudget(budgetId);
  const online = useOnline();
  const cachedAt = useCachedAt();

  const budgetList = useLoad(() => api.listBudgets(), [budgetId]);
  const budgets: Budget[] = budgetList.data?.items ?? [];

  const section = pathname.split("/")[3] ?? "dashboard";

  // Pending review count for the nav badge; the review page announces changes.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick(n => n + 1);
    window.addEventListener(STAGED_CHANGED, bump);
    return () => window.removeEventListener(STAGED_CHANGED, bump);
  }, []);
  const pending = useLoad(
    () =>
      api.listStaged({
        params: { budgetId },
        query: { limit: 1, status: "pending" },
      }),
    [budgetId, pathname, tick],
  ).data?.pendingCount;
  const pendingProposals = useLoad(
    () =>
      api.listProposals({
        params: { budgetId },
        query: { status: "pending", limit: 50 },
      }),
    [budgetId, pathname, tick],
  ).data?.items.length;

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(undefined);
    const name = String(new FormData(e.currentTarget).get("name"));
    try {
      const b = await api.createBudget({ body: { name } });
      setCreating(false);
      router.push(`/b/${b.id}/dashboard`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create the budget",
      );
    }
  }

  return (
    <div className="mx-auto max-w-6xl p-4 pb-24 md:pb-4">
      {!online ? (
        <p
          role="status"
          className="mb-4 rounded-md bg-warning-soft p-2 text-sm text-warning"
        >
          Offline. Showing saved data
          {cachedAt ? ` from ${new Date(cachedAt).toLocaleString()}` : ""}.
          Adding and editing are disabled until you reconnect.
        </p>
      ) : null}
      <header className="mb-6 flex flex-wrap items-center gap-3 border-b border-border pb-4 md:gap-4">
        <Link href="/app" className="text-xl font-bold">
          Kash
        </Link>
        <div className="min-w-0 flex-1 md:w-56 md:flex-none">
          <Select
            aria-label="Budget"
            value={budgetId}
            onChange={e =>
              e.target.value === "__new"
                ? setCreating(true)
                : router.push(`/b/${e.target.value}/${section}`)
            }
          >
            {budgets.map(b => (
              <option key={b.id} value={b.id}>
                {b.role === "owner" ? b.name : `${b.name} (${b.role})`}
              </option>
            ))}
            <option value="__new">+ New budget</option>
          </Select>
        </div>
        <nav className="hidden flex-wrap gap-3 text-sm md:flex">
          {NAV.map(([slug, label]) => (
            <Link
              key={slug}
              href={`/b/${budgetId}/${slug}`}
              className={
                section === slug
                  ? "font-semibold underline"
                  : "text-muted-foreground hover:underline"
              }
            >
              {label}
              {slug === "proposals" && pendingProposals ? (
                <span
                  data-testid="proposals-badge"
                  className="ml-1 rounded-full bg-primary px-1.5 text-xs text-primary-foreground"
                >
                  {pendingProposals}
                </span>
              ) : null}
              {slug === "proposals" && pendingProposals ? (
                <span className="ml-1 rounded-full bg-primary px-1.5 text-primary-foreground">
                  {pendingProposals}
                </span>
              ) : null}
              {slug === "review" && pending ? (
                <span
                  data-testid="review-badge"
                  className="ml-1 rounded-full bg-primary px-1.5 text-xs text-primary-foreground"
                >
                  {pending}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <Button
          variant="ghost"
          size="sm"
          className="md:ml-auto"
          onClick={async () => {
            await authClient.signOut();
            // Per-user data saved for offline use must not outlive the session.
            await clearOfflineData();
            router.push("/sign-in");
            router.refresh();
          }}
        >
          Sign out
        </Button>
      </header>
      {creating ? (
        <form onSubmit={create} className="mb-6 flex max-w-md items-end gap-2">
          <Input
            name="name"
            placeholder="Budget name"
            required
            minLength={2}
            aria-label="New budget name"
            autoFocus
          />
          <Button type="submit">Create</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setCreating(false)}
          >
            Cancel
          </Button>
          <ErrorText>{error}</ErrorText>
        </form>
      ) : null}
      {children}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-background pb-[env(safe-area-inset-bottom)] overflow-x-auto md:hidden"
      >
        {NAV.map(([slug, label]) => (
          <Link
            key={slug}
            href={`/b/${budgetId}/${slug}`}
            aria-current={section === slug ? "page" : undefined}
            className={`flex min-h-14 min-w-[4.5rem] flex-1 shrink-0 items-center justify-center px-1 text-center text-xs ${
              section === slug
                ? "font-semibold text-foreground"
                : "text-muted-foreground"
            }`}
          >
            {label}
            {slug === "review" && pending ? (
              <span className="ml-1 rounded-full bg-primary px-1.5 text-primary-foreground">
                {pending}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      {budget ? <ChatPanel budgetId={budgetId} /> : null}
      {budget && canWrite && online ? (
        <QuickAdd budgetId={budgetId} currency={currency} />
      ) : null}
    </div>
  );
}
