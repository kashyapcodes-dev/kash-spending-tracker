"use client";

import { useState } from "react";
import { Card } from "@/components/ui";
import { api } from "@/lib/api";
import { ProposalCard } from "@/components/proposal-card";
import { useBudget, useLoad } from "@/components/use-budget";

const TABS = ["pending", "approved", "rejected", "expired", "failed"] as const;

export function ProposalsView({ budgetId }: { budgetId: string }) {
  const { canWrite, online, currency } = useBudget(budgetId);
  const [status, setStatus] = useState<(typeof TABS)[number]>("pending");
  const list = useLoad(
    () =>
      api.listProposals({ params: { budgetId }, query: { status, limit: 50 } }),
    [budgetId, status],
  );
  const cats = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const name = (id: unknown) =>
    cats.data?.items.find(c => c.id === id)?.name ??
    (id ? "a category" : "uncategorised");
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Proposals</h1>
      <p className="text-sm text-muted-foreground">
        Changes suggested by the assistant or an AI client. Nothing is applied
        until you approve it.
      </p>
      <div className="flex flex-wrap gap-2">
        {TABS.map(t => (
          <button
            key={t}
            onClick={() => setStatus(t)}
            className={`rounded-full px-3 py-1 text-sm ${status === t ? "bg-primary text-primary-foreground" : "bg-muted"}`}
          >
            {t}
          </button>
        ))}
      </div>
      {list.data?.items.length === 0 ? (
        <Card className="text-sm text-muted-foreground">
          No {status} proposals.
        </Card>
      ) : null}
      {list.data?.items.map(p => (
        <ProposalCard
          key={p.id}
          budgetId={budgetId}
          proposal={p}
          currency={currency}
          canDecide={canWrite && online}
          categoryName={name}
          onChange={() => list.reload()}
        />
      ))}
    </section>
  );
}
