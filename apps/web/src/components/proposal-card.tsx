"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Proposal } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, RefundBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { STAGED_CHANGED } from "@/lib/pwa";

type Rec = Record<string, unknown>;
const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";

const KIND = {
  create: "text-success",
  delete: "text-danger line-through",
  update: "",
} as const;

/**
 * A pending change the agent proposed. The diff is computed by the server; the agent's own
 * one-line summary is shown as plain text beside it. Operations can be unticked before approving.
 */
export function ProposalCard({
  budgetId,
  proposal,
  currency,
  canDecide,
  categoryName,
  onChange,
}: {
  budgetId: string;
  proposal: Proposal;
  currency: string;
  canDecide: boolean;
  categoryName: (id: unknown) => string;
  onChange: (p: Proposal) => void;
}) {
  const ops = proposal.operations.map((_, i) => i);
  const [picked, setPicked] = useState<Set<number>>(new Set(ops));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const byIndex = useMemo(() => {
    const m = new Map<number, Proposal["preview"]["items"]>();
    for (const it of proposal.preview.items)
      m.set(it.index, [...(m.get(it.index) ?? []), it]);
    return m;
  }, [proposal]);

  const show = (key: string, v: unknown) => {
    if (key === "categoryId") return categoryName(v ?? null);
    if (v === null || v === undefined) return "none";
    if (key === "amountCents") return formatMoney(Number(v), currency);
    if (key === "categoryId") return categoryName(v);
    return String(v);
  };
  const t = proposal.preview.totals;
  const pending = proposal.status === "pending";

  async function decide(kind: "approve" | "reject") {
    setBusy(true);
    setError(undefined);
    try {
      const p =
        kind === "approve"
          ? await api.approveProposal({
              params: { budgetId, proposalId: proposal.id },
              body:
                picked.size === ops.length
                  ? {}
                  : { operationIndexes: [...picked].sort((a, b) => a - b) },
            })
          : await api.rejectProposal({
              params: { budgetId, proposalId: proposal.id },
            });
      onChange(p);
      window.dispatchEvent(new Event(STAGED_CHANGED));
    } catch (e) {
      setError(msg(e));
      // A conflict marks the proposal failed on the server; show its new state.
      api
        .getProposal({ params: { budgetId, proposalId: proposal.id } })
        .then(onChange, () => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="proposal-card" className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-semibold">Proposed change</span>
        <span
          data-testid="proposal-status"
          className="rounded-full bg-muted px-2 py-0.5 text-xs"
        >
          {proposal.status}
        </span>
        <span className="text-xs text-muted-foreground">
          via {proposal.origin === "mcp" ? "an AI client" : "chat"}
        </span>
      </div>
      <p className="text-muted-foreground">{proposal.summary}</p>
      <ul className="flex flex-col gap-1">
        {ops.map(i => (
          <li key={i} className="flex gap-2">
            {pending && canDecide && ops.length > 1 ? (
              <input
                type="checkbox"
                aria-label={`Include operation ${i + 1}`}
                checked={picked.has(i)}
                onChange={() =>
                  setPicked(p => {
                    const n = new Set(p);
                    if (!n.delete(i)) n.add(i);
                    return n;
                  })
                }
              />
            ) : null}
            <div className="flex flex-col">
              {(byIndex.get(i) ?? []).map((it, n) => {
                const before = (it.before ?? {}) as Rec;
                const after = (it.after ?? {}) as Rec;
                const changed =
                  it.kind === "update"
                    ? Object.keys(after).filter(
                        k =>
                          JSON.stringify(before[k]) !==
                          JSON.stringify(after[k]),
                      )
                    : [];
                return (
                  <div key={n} data-testid="diff-row" className={KIND[it.kind]}>
                    <span className="font-medium">
                      {it.kind === "create"
                        ? "+ "
                        : it.kind === "delete"
                          ? "− "
                          : "~ "}
                      {it.label}
                    </span>
                    {before.type === "refund" || after.type === "refund" ? (
                      <RefundBadge />
                    ) : null}
                    {it.kind === "update" ? (
                      <span className="text-muted-foreground">
                        {changed.map(k => (
                          <span key={k} className="ml-2">
                            {k === "categoryId"
                              ? "category"
                              : k === "amountCents"
                                ? "amount"
                                : k}
                            : {show(k, before[k])} → {show(k, after[k])}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="ml-2 text-muted-foreground">
                        {typeof (it.after ?? it.before)?.amountCents ===
                        "number"
                          ? show(
                              "amountCents",
                              (it.after ?? it.before)?.amountCents,
                            )
                          : ""}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t.created} added, {t.updated} changed, {t.deleted} removed. Net effect:
        expenses {formatMoney(t.expenseDeltaCents, currency)}, income{" "}
        {formatMoney(t.incomeDeltaCents, currency)}.
      </p>
      <ErrorText>{error}</ErrorText>
      {pending && canDecide ? (
        <div className="flex gap-2">
          <Button
            disabled={busy || picked.size === 0}
            onClick={() => void decide("approve")}
          >
            Approve
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void decide("reject")}
          >
            Reject
          </Button>
        </div>
      ) : null}
      {proposal.status === "approved" ? (
        <p>
          Applied.{" "}
          <Link href={`/b/${budgetId}/expenses`} className="underline">
            View transactions
          </Link>
        </p>
      ) : null}
      {proposal.status === "failed" ? (
        <p className="text-danger">
          Nothing was applied:{" "}
          {String(
            (proposal.result as { reason?: string } | null)?.reason ??
              "it failed",
          )}
        </p>
      ) : null}
    </Card>
  );
}
