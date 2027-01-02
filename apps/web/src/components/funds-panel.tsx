"use client";

import { useState } from "react";
import type { Fund } from "@kash/contract";
import { Card, ErrorText, Select } from "@/components/ui";
import { useLoad } from "@/components/use-budget";
import { api } from "@/lib/api";
import { formatMoney, todayLocal } from "@/lib/format";

/**
 * The figures of every savings fund of a budget (ADR-0019), for a year or all time. Renders
 * nothing while the budget has no fund. Reloads when budget data changes, and whenever
 * `refreshKey` changes, for edits made on the same screen.
 */
export function FundsPanel({
  budgetId,
  currency,
  refreshKey,
}: {
  budgetId: string;
  currency: string;
  refreshKey?: unknown;
}) {
  const thisYear = Number(todayLocal().slice(0, 4));
  const [year, setYear] = useState<number | null>(thisYear);
  const { data, error } = useLoad(
    () =>
      api.reportFunds({
        params: { budgetId },
        query: year === null ? {} : { year },
      }),
    [budgetId, year, refreshKey],
  );
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data || data.funds.length === 0) return null;

  const first = Math.min(
    thisYear,
    ...data.funds.map(f => Number(f.startDate.slice(0, 4))),
  );
  const years = Array.from(
    { length: thisYear - first + 1 },
    (_, i) => thisYear - i,
  );

  return (
    <section aria-label="Savings funds" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Savings funds</h2>
        <Select
          aria-label="Fund period"
          className="w-32"
          value={year ?? "all"}
          onChange={e =>
            setYear(e.target.value === "all" ? null : Number(e.target.value))
          }
        >
          {years.map(y => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="all">All time</option>
        </Select>
      </div>
      {/* Figures of the previously chosen period are never shown under the new one. */}
      {data.year === year ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.funds.map(f => (
            <FundCard key={f.categoryId} fund={f} currency={currency} />
          ))}
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Loading funds…
        </p>
      )}
    </section>
  );
}

function FundCard({ fund, currency }: { fund: Fund; currency: string }) {
  const overspent = fund.availableCents < 0;
  const figures: [string, string, number | null][] = [
    ["planned", "Planned", fund.plannedCents],
    ["set-aside", "Set aside", fund.setAsideCents],
    ["spent", "Spent", fund.spentCents],
    ["left", "Left", fund.availableCents],
    ["owed", "Owed to checking", fund.owedBackCents],
  ];
  return (
    <Card data-testid={`fund-${fund.categoryName}`}>
      <h3 className="font-semibold break-words">{fund.categoryName}</h3>
      <dl className="mt-1 text-sm">
        {figures.map(([id, label, cents]) => {
          if (cents === null) return null;
          const bad = id === "left" && overspent;
          return (
            <div key={id} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd
                data-testid={`fund-${id}`}
                className={bad ? "font-semibold text-danger" : "font-medium"}
              >
                {formatMoney(cents, currency)}
              </dd>
            </div>
          );
        })}
      </dl>
      {overspent ? <p className="mt-1 text-sm text-danger">Overspent</p> : null}
    </Card>
  );
}
