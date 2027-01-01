"use client";

import { useState } from "react";
import { Input } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useBudget, useLoad } from "@/components/use-budget";

function defaults() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const last = (yy: number, mm: number) => new Date(yy, mm, 0).getDate();
  return {
    aFrom: `${prev.y}-${p(prev.m)}-01`,
    aTo: `${prev.y}-${p(prev.m)}-${p(last(prev.y, prev.m))}`,
    bFrom: `${y}-${p(m)}-01`,
    bTo: `${y}-${p(m)}-${p(last(y, m))}`,
  };
}

export function CompareView({ budgetId }: { budgetId: string }) {
  const { currency } = useBudget(budgetId);
  const [range, setRange] = useState(defaults);
  const ok = range.aFrom <= range.aTo && range.bFrom <= range.bTo;
  const { data } = useLoad(
    () =>
      ok
        ? api.reportCompare({ params: { budgetId }, query: range })
        : Promise.resolve(undefined),
    [budgetId, range.aFrom, range.aTo, range.bFrom, range.bTo],
  );
  const money = (c: number) => formatMoney(c, currency);
  const pct = (p: number | null) =>
    p === null ? "n/a" : `${(p * 100).toFixed(1)}%`;
  const set =
    (k: keyof typeof range) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setRange(r => ({ ...r, [k]: e.target.value }));

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Compare</h1>
      <div className="grid gap-4 md:grid-cols-2">
        {(["a", "b"] as const).map(p => (
          <fieldset
            key={p}
            className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3"
          >
            <legend className="px-1 text-sm font-semibold">
              Period {p.toUpperCase()}
            </legend>
            <label className="text-sm">
              From{" "}
              <Input
                type="date"
                value={range[`${p}From`]}
                onChange={set(`${p}From`)}
                aria-label={`Period ${p.toUpperCase()} from`}
                className="w-40"
              />
            </label>
            <label className="text-sm">
              To{" "}
              <Input
                type="date"
                value={range[`${p}To`]}
                onChange={set(`${p}To`)}
                aria-label={`Period ${p.toUpperCase()} to`}
                className="w-40"
              />
            </label>
          </fieldset>
        ))}
      </div>
      {!ok ? (
        <p role="alert" className="text-sm text-red-600">
          Each period must start on or before it ends
        </p>
      ) : null}
      {data ? (
        <>
          <table className="w-full max-w-2xl text-sm" aria-label="Totals">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th />
                <th className="text-right">A</th>
                <th className="text-right">B</th>
                <th className="text-right">Change</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Income", "incomeCents"],
                  ["Expenses", "expenseCents"],
                  ["Net", "netCents"],
                ] as const
              ).map(([label, key]) => (
                <tr key={key} className="border-t border-border">
                  <td className="py-2">{label}</td>
                  <td className="text-right">
                    {money(data.periodA.totals[key])}
                  </td>
                  <td className="text-right">
                    {money(data.periodB.totals[key])}
                  </td>
                  <td className="text-right" data-testid={`delta-${key}`}>
                    {money(data.comparison.totalsDelta[key])}
                    {key === "expenseCents"
                      ? ` (${pct(data.comparison.totalsDelta.expensePct)})`
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="w-full text-sm" aria-label="Categories">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th>Category</th>
                <th className="text-right">A</th>
                <th className="text-right">B</th>
                <th className="text-right">Change</th>
              </tr>
            </thead>
            <tbody>
              {data.comparison.categories.map(c => (
                <tr
                  key={c.categoryId ?? "none"}
                  className="border-t border-border"
                >
                  <td className="py-2">{c.name}</td>
                  <td className="text-right">
                    {c.periodA ? money(c.periodA.totalCents) : "-"}
                  </td>
                  <td className="text-right">
                    {c.periodB ? money(c.periodB.totalCents) : "-"}
                  </td>
                  <td className="text-right">
                    {money(c.delta.totalCents)} ({pct(c.delta.totalPct)})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid gap-6 md:grid-cols-2">
            {(
              [
                ["A", data.periodA],
                ["B", data.periodB],
              ] as const
            ).map(([label, p]) => (
              <div key={label}>
                <h2 className="mb-2 font-semibold">
                  Top expenses, period {label}
                </h2>
                <ol className="list-decimal pl-5 text-sm">
                  {p.topExpenses.map(t => (
                    <li key={t.id}>
                      {t.name} · {money(t.amountCents)} · {t.date}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
