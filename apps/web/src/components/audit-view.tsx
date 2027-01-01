"use client";

import { api } from "@/lib/api";
import { useBudget, useLoad } from "@/components/use-budget";

/** What the assistant and AI clients did in this budget (owners only). */
export function AuditView({ budgetId }: { budgetId: string }) {
  const { budget } = useBudget(budgetId);
  const log = useLoad(
    () =>
      budget?.role === "owner"
        ? api.listAgentAudit({ params: { budgetId }, query: { limit: 50 } })
        : Promise.resolve({ items: [], nextCursor: null }),
    [budgetId, budget?.role],
  );
  if (budget?.role !== "owner") return null;
  return (
    <section aria-label="Agent activity" className="mt-8 flex flex-col gap-2">
      <h2 className="text-xl font-bold">Agent activity</h2>
      {log.data?.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : null}
      <ul className="flex flex-col gap-1 text-sm">
        {log.data?.items.map(e => (
          <li key={e.id} className="flex flex-wrap gap-x-3">
            <span className="text-muted-foreground">
              {new Date(e.createdAt).toLocaleString()}
            </span>
            <span>{e.event.replace("_", " ")}</span>
            {e.tool ? <code>{e.tool}</code> : null}
            <span>{e.origin}</span>
            <span className={e.outcome === "ok" ? "" : "text-red-600"}>
              {e.outcome}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
