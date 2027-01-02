"use client";

import { useMemo, useState } from "react";
import type { Staged } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { STAGED_CHANGED } from "@/lib/pwa";
import { useBudget, useLoad } from "@/components/use-budget";

/** Marks a category picker value as "a refund of this category". */
const REFUND = "refund:";

/** A bank sync runs in the background, so rows can arrive while this page is open. */
const REFRESH_MS = 5_000;

/**
 * While rows are on screen, later arrivals are held back so that nothing moves under the user or
 * joins a bulk action unseen. With none on screen, everything shows at once.
 */
function useHeldArrivals(rows: Staged[]) {
  const [admitted, setAdmitted] = useState<ReadonlySet<string>>(new Set());
  const admit = () => setAdmitted(new Set(rows.map(r => r.id)));
  let shown = rows.filter(r => admitted.has(r.id));
  if (shown.length === 0 && rows.length > 0) {
    // Set during render, so that no frame shows rows that are not yet admitted.
    admit();
    shown = rows;
  }
  return { shown, held: rows.length - shown.length, reveal: admit };
}

const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";

export function ReviewView({ budgetId }: { budgetId: string }) {
  const { canWrite: roleCanWrite, online, currency } = useBudget(budgetId);
  const canWrite = roleCanWrite && online;
  const queue = useLoad(
    () =>
      api.listStaged({
        params: { budgetId },
        query: { status: "pending", limit: 200 },
      }),
    [budgetId],
    { refreshMs: REFRESH_MS },
  );
  const batches = useLoad(
    () => api.listImportBatches({ params: { budgetId } }),
    [budgetId],
    { refreshMs: REFRESH_MS },
  );
  const cats = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const accounts = useLoad(
    () => api.listAccounts({ params: { budgetId } }),
    [budgetId],
  );
  const accountList = accounts.data?.items ?? [];
  const defaultAccount = accountList.find(a => a.isDefault);
  const accountName = (id: string | null) =>
    (id ? accountList.find(a => a.id === id) : defaultAccount)?.name ?? "";
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** Picker values the user changed; absent means "use the suggestion". */
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const {
    shown: items,
    held,
    reveal,
  } = useHeldArrivals(queue.data?.items ?? []);
  const groups = useMemo(() => {
    const m = new Map<string, Staged[]>();
    for (const s of items) m.set(s.batchId, [...(m.get(s.batchId) ?? []), s]);
    return [...m.entries()];
  }, [items]);
  const label = (id: string) =>
    batches.data?.items.find(b => b.id === id)?.label ?? "Import";
  const pickOf = (s: Staged) => choice[s.id] ?? s.suggestedCategoryId ?? "";
  const itemOf = (s: Staged) => {
    const pick = pickOf(s);
    return pick.startsWith(REFUND)
      ? { id: s.id, categoryId: pick.slice(REFUND.length), asRefund: true }
      : { id: s.id, categoryId: pick || null };
  };
  const acceptable = (s: Staged) => !s.pendingAtBank;

  const toggle = (id: string) =>
    setPicked(p => {
      const n = new Set(p);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  async function run(fn: () => Promise<string>) {
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(await fn());
      setPicked(new Set());
      queue.reload();
      batches.reload();
      window.dispatchEvent(new Event(STAGED_CHANGED));
    } catch (e) {
      setError(msg(e));
    }
  }

  const acceptAsTransfer = (s: Staged, transferAccountId: string) =>
    run(async () => {
      await api.acceptStaged({
        params: { budgetId },
        body: { items: [{ id: s.id, transferAccountId }] },
      });
      return `Recorded a transfer ${
        s.type === "expense"
          ? `to ${accountName(transferAccountId)}`
          : `from ${accountName(transferAccountId)}`
      }.`;
    });
  const accept = (rows: Staged[]) =>
    run(async () => {
      const r = await api.acceptStaged({
        params: { budgetId },
        body: { items: rows.map(itemOf) },
      });
      return `Accepted ${r.accepted} transaction(s).`;
    });
  const dismiss = (rows: Staged[]) =>
    run(async () => {
      const r = await api.dismissStaged({
        params: { budgetId },
        body: { ids: rows.map(s => s.id) },
      });
      return `Dismissed ${r.dismissed} row(s).`;
    });

  const selected = items.filter(s => picked.has(s.id));
  // A likely transfer needs a decision, so it is not part of "accept all".
  const clean = items.filter(
    s =>
      !s.duplicateConfidence && !s.suggestedTransferAccountId && acceptable(s),
  );

  return (
    <section className="flex flex-col gap-4">
      {/* The control sits beside the heading so that its appearing moves no row. */}
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Review</h1>
        {held > 0 ? (
          <Button size="sm" variant="outline" onClick={reveal}>
            Show {held} new {held === 1 ? "row" : "rows"}
          </Button>
        ) : null}
      </div>
      <ErrorText>{error}</ErrorText>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {items.length === 0 && queue.data ? (
        <p className="text-sm text-muted-foreground">
          Nothing to review. Import a CSV or connect a bank.
        </p>
      ) : null}
      {canWrite && items.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={selected.filter(acceptable).length === 0}
            onClick={() => void accept(selected.filter(acceptable))}
          >
            Accept selected
          </Button>
          <Button
            variant="ghost"
            disabled={selected.length === 0}
            onClick={() => void dismiss(selected)}
          >
            Dismiss selected
          </Button>
          <Button
            variant="ghost"
            disabled={clean.length === 0}
            onClick={() => void accept(clean)}
          >
            Accept all without duplicates
          </Button>
        </div>
      ) : null}
      {groups.map(([batchId, rows]) => (
        <Card key={batchId} className="flex flex-col gap-2">
          <h2 className="font-semibold">{label(batchId)}</h2>
          <ul className="flex flex-col divide-y divide-border">
            {rows.map(s => (
              <li
                key={s.id}
                data-testid="staged-row"
                className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${
                  s.pendingAtBank ? "text-muted-foreground" : ""
                }`}
              >
                {canWrite ? (
                  <input
                    type="checkbox"
                    aria-label={`Select ${s.name}`}
                    checked={picked.has(s.id)}
                    disabled={s.pendingAtBank}
                    onChange={() => toggle(s.id)}
                  />
                ) : null}
                <span className="text-sm">{s.date}</span>
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {accountList.length > 1 ? (
                  <span
                    className="text-xs text-muted-foreground"
                    data-testid="staged-account"
                  >
                    {accountName(s.accountId)}
                  </span>
                ) : null}
                <span className="text-sm font-medium">
                  {s.type === "expense" ? "-" : "+"}
                  {formatMoney(s.amountCents, currency)}
                </span>
                {canWrite ? (
                  <Select
                    aria-label={`Category for ${s.name}`}
                    className="w-40"
                    value={pickOf(s)}
                    onChange={e =>
                      setChoice(c => ({ ...c, [s.id]: e.target.value }))
                    }
                  >
                    <option value="">Uncategorised</option>
                    {cats.data?.items
                      .filter(c => c.kind === s.type)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    {s.type === "income" ? (
                      <optgroup label="Refund of">
                        {cats.data?.items
                          .filter(c => c.kind === "expense" && c.isActive)
                          .map(c => (
                            <option key={c.id} value={REFUND + c.id}>
                              {c.name}
                            </option>
                          ))}
                      </optgroup>
                    ) : null}
                  </Select>
                ) : null}
                {s.suggestedTransferAccountId ? (
                  <span
                    data-testid="transfer-note"
                    className="flex basis-full flex-wrap items-center gap-2 text-xs text-info"
                  >
                    Looks like a transfer {s.type === "expense" ? "to" : "from"}{" "}
                    {accountName(s.suggestedTransferAccountId)}. Recording it as
                    a transfer keeps it out of income and expenses.
                    {canWrite && acceptable(s) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void acceptAsTransfer(
                            s,
                            s.suggestedTransferAccountId as string,
                          )
                        }
                      >
                        Accept as transfer
                      </Button>
                    ) : null}
                  </span>
                ) : null}
                {s.pendingAtBank ? (
                  <span className="basis-full text-xs text-muted-foreground">
                    Still pending at the bank. It can be accepted once it posts.
                  </span>
                ) : null}
                {s.duplicateConfidence && !s.duplicateOf ? (
                  <span
                    data-testid="duplicate-note"
                    className="basis-full text-xs text-warning"
                  >
                    Possible duplicate of another row in the queue.
                  </span>
                ) : null}
                {s.duplicateConfidence && s.duplicateOf ? (
                  <span
                    data-testid="duplicate-note"
                    className="basis-full text-xs text-warning"
                  >
                    {s.duplicateConfidence === "exact"
                      ? "Duplicate"
                      : "Possible duplicate"}{" "}
                    of &quot;{s.duplicateOf.name}&quot; on {s.duplicateOf.date}{" "}
                    ({formatMoney(s.duplicateOf.amountCents, currency)}).
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </section>
  );
}
