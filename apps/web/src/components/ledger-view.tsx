"use client";

import { useState } from "react";
import {
  LEDGER_RESULT_LABEL,
  type LedgerResponse,
  type LedgerResult,
} from "@kash/contract";
import { Card, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoney, todayLocal } from "@/lib/format";
import { useBudget, useLoad } from "@/components/use-budget";

function thisMonth() {
  const today = todayLocal();
  const [y, m] = today.split("-").map(Number) as [number, number];
  // Day 0 of the next month is the last day of this one; pure calendar arithmetic.
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: `${today.slice(0, 8)}01`,
    to: `${today.slice(0, 8)}${String(last).padStart(2, "0")}`,
  };
}

export const RESULT_TONE: Record<LedgerResult, string> = {
  surplus: "text-emerald-700",
  deficit: "text-red-700",
  even: "text-muted-foreground",
};

function Side({
  title,
  side,
  money,
  testId,
}: {
  title: string;
  side: LedgerResponse["income"];
  money: (c: number) => string;
  testId: string;
}) {
  return (
    <Card className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="font-semibold">{title}</h2>
      {side.categories.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in this range.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {side.categories.map(c => (
              <tr
                key={c.categoryId ?? "none"}
                className="border-t border-border"
              >
                <td className="py-1.5">{c.name}</td>
                <td className="text-right text-muted-foreground">{c.count}</td>
                <td className="text-right">{money(c.totalCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <td className="py-1.5">Total</td>
              <td className="text-right text-muted-foreground">{side.count}</td>
              <td className="text-right" data-testid={`${testId}-total`}>
                {money(side.totalCents)}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </Card>
  );
}

/**
 * M10: the budget as a ledger. Money in and money out by category, the difference as a surplus or
 * a deficit, and where the money sits. Transfers are neither money in nor money out.
 */
export function LedgerView({ budgetId }: { budgetId: string }) {
  const { currency } = useBudget(budgetId);
  const [range, setRange] = useState(thisMonth);
  const ok = range.from <= range.to;
  const { data, error } = useLoad(
    () =>
      ok
        ? api.reportLedger({ params: { budgetId }, query: range })
        : Promise.resolve(undefined),
    [budgetId, range.from, range.to],
  );
  const money = (c: number) => formatMoney(c, currency);
  const set = (k: "from" | "to") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setRange(r => ({ ...r, [k]: e.target.value }));

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Ledger</h1>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          From{" "}
          <Input
            type="date"
            value={range.from}
            onChange={set("from")}
            aria-label="From"
          />
        </label>
        <label className="text-sm">
          To{" "}
          <Input
            type="date"
            value={range.to}
            onChange={set("to")}
            aria-label="To"
          />
        </label>
      </div>
      {!ok ? <ErrorText>From must not be after To.</ErrorText> : null}
      <ErrorText>{error}</ErrorText>
      {data ? (
        <>
          <Card className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-sm text-muted-foreground">
                Money in {money(data.income.totalCents)} − money out{" "}
                {money(data.expense.totalCents)}
              </div>
              <div
                className={`text-3xl font-bold ${RESULT_TONE[data.result]}`}
                data-testid="ledger-result"
              >
                {LEDGER_RESULT_LABEL[data.result]}{" "}
                <span data-testid="ledger-net">
                  {money(Math.abs(data.netCents))}
                </span>
              </div>
            </div>
            {data.transfers.count > 0 ? (
              <p
                className="text-sm text-muted-foreground"
                data-testid="ledger-transfers"
              >
                {data.transfers.count === 1
                  ? `1 transfer (${money(data.transfers.totalCents)}) moved money between accounts. It is not money in or out.`
                  : `${data.transfers.count} transfers (${money(data.transfers.totalCents)}) moved money between accounts. They are not money in or out.`}
              </p>
            ) : null}
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Side
              title="Money in"
              side={data.income}
              money={money}
              testId="ledger-in"
            />
            <Side
              title="Money out"
              side={data.expense}
              money={money}
              testId="ledger-out"
            />
          </div>
          <Card className="flex flex-col gap-2">
            <h2 className="font-semibold">Accounts</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th>Account</th>
                    <th className="text-right">Start</th>
                    <th className="text-right">In</th>
                    <th className="text-right">Out</th>
                    <th className="text-right">End</th>
                  </tr>
                </thead>
                <tbody>
                  {data.accounts.map(a => (
                    <tr
                      key={a.id}
                      className="border-t border-border"
                      data-testid="ledger-account"
                    >
                      <td className="py-1.5">{a.name}</td>
                      <td className="text-right">
                        {money(a.startBalanceCents)}
                      </td>
                      <td className="text-right">{money(a.inCents)}</td>
                      <td className="text-right">{money(a.outCents)}</td>
                      <td
                        className={`text-right font-semibold ${a.endBalanceCents < 0 ? "text-red-700" : ""}`}
                        data-testid={`ledger-end-${a.name}`}
                      >
                        {money(a.endBalanceCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border font-semibold">
                    <td className="py-1.5">All accounts</td>
                    <td className="text-right">
                      {money(
                        data.accounts.reduce(
                          (s, a) => s + a.startBalanceCents,
                          0,
                        ),
                      )}
                    </td>
                    <td />
                    <td />
                    <td className="text-right" data-testid="ledger-end-total">
                      {money(
                        data.accounts.reduce(
                          (s, a) => s + a.endBalanceCents,
                          0,
                        ),
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              The accounts changed by{" "}
              {money(data.accounts.reduce((s, a) => s + a.changeCents, 0))}
              {data.beforeOpeningCents !== 0
                ? `; ${money(data.beforeOpeningCents)} is dated before an account's opening date and is not in its balance`
                : ", the same as the net"}
              .
            </p>
          </Card>
        </>
      ) : null}
    </section>
  );
}
