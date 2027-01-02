import {
  categoryKindOf,
  flowTotals,
  SPEND_SIGN,
  type CompareResponse,
  type LedgerResponse,
  type LedgerType,
  type SummaryResponse,
} from "@kash/contract";
import { daysInclusive } from "../dates";
import { roundDiv } from "../money";

export interface ReportRow {
  id: string;
  /** Transfers may be passed in; every total here leaves them out (ADR-0015). */
  type: LedgerType;
  name: string;
  amountCents: number;
  date: string;
  categoryId: string | null;
}

export type CategoryNames = ReadonlyMap<string, string>;
export const UNCATEGORIZED = "Uncategorized";

const nameOf = (id: string | null, names: CategoryNames) =>
  id === null ? UNCATEGORIZED : (names.get(id) ?? UNCATEGORIZED);

/** Spending per category: purchases less refunds. `count` is purchases only. */
function groupExpenses(rows: readonly ReportRow[]) {
  const groups = new Map<
    string | null,
    { totalCents: number; count: number }
  >();
  for (const r of rows) {
    if (categoryKindOf(r.type) !== "expense") continue;
    const g = groups.get(r.categoryId) ?? { totalCents: 0, count: 0 };
    g.totalCents += SPEND_SIGN[r.type] * r.amountCents;
    if (r.type === "expense") g.count += 1;
    groups.set(r.categoryId, g);
  }
  return groups;
}

/** Dashboard aggregation. `rows` must already be limited to the range. */
export function summarize(
  rows: readonly ReportRow[],
  range: { from: string; to: string },
  names: CategoryNames,
  excludedCategoryIds: readonly string[] = [],
): SummaryResponse {
  const days = daysInclusive(range.from, range.to);
  const excluded = new Set(excludedCategoryIds);
  const isExcluded = (r: ReportRow) =>
    categoryKindOf(r.type) === "expense" &&
    r.categoryId !== null &&
    excluded.has(r.categoryId);
  const counted = rows.filter(r => !isExcluded(r));
  const { incomeCents, expenseCents, netCents, result } = flowTotals(counted);
  const expenseCount = counted.filter(r => r.type === "expense").length;
  const excludedExpenseCount = rows.filter(
    r => r.type === "expense" && isExcluded(r),
  ).length;
  const categories = [...groupExpenses(rows)].map(([categoryId, g]) => ({
    categoryId,
    name: nameOf(categoryId, names),
    totalCents: g.totalCents,
    expenseCount: g.count,
    excluded: categoryId !== null && excluded.has(categoryId),
  }));
  categories.sort(
    (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
  );
  return {
    range: { ...range, days },
    totals: {
      incomeCents,
      expenseCents,
      netCents,
      result,
      expenseCount,
      excludedExpenseCount,
      avgExpensePerDayCents: roundDiv(expenseCents, days),
    },
    categories,
  };
}

type Period = CompareResponse["periodA"];

export function summarizePeriod(
  rows: readonly ReportRow[],
  range: { from: string; to: string },
  names: CategoryNames,
): Period {
  const days = daysInclusive(range.from, range.to);
  const { incomeCents, expenseCents, netCents, result } = flowTotals(rows);
  const incomeCount = rows.filter(r => r.type === "income").length;
  const expenseCount = rows.filter(r => r.type === "expense").length;
  const categorySummary = [...groupExpenses(rows)].map(([categoryId, g]) => ({
    categoryId,
    name: nameOf(categoryId, names),
    totalCents: g.totalCents,
    count: g.count,
    averageCents: roundDiv(g.totalCents, g.count),
  }));
  categorySummary.sort(
    (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
  );
  const topExpenses = rows
    .filter(r => r.type === "expense")
    .sort(
      (a, b) =>
        b.amountCents - a.amountCents ||
        b.date.localeCompare(a.date) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 10)
    .map(r => ({
      id: r.id,
      name: r.name,
      amountCents: r.amountCents,
      date: r.date,
      categoryId: r.categoryId,
    }));
  return {
    range: { ...range, days },
    totals: {
      incomeCents,
      expenseCents,
      netCents,
      result,
      incomeCount,
      expenseCount,
      avgExpenseCents: roundDiv(expenseCents, expenseCount),
      avgIncomeCents: roundDiv(incomeCents, incomeCount),
      avgExpensePerDayCents: roundDiv(expenseCents, days),
      days,
    },
    categorySummary,
    topExpenses,
  };
}

// Refunds can leave a period at or below zero, where a percentage change means nothing.
const pct = (delta: number, base: number): number | null =>
  base > 0 ? delta / base : null;

export function compare(a: Period, b: Period): CompareResponse["comparison"] {
  const byCat = (p: Period) =>
    new Map(p.categorySummary.map(c => [c.categoryId, c]));
  const aMap = byCat(a);
  const bMap = byCat(b);
  const ids = new Set<string | null>([...aMap.keys(), ...bMap.keys()]);
  const categories = [...ids].map(categoryId => {
    const pa = aMap.get(categoryId) ?? null;
    const pb = bMap.get(categoryId) ?? null;
    const totalCents = (pb?.totalCents ?? 0) - (pa?.totalCents ?? 0);
    return {
      categoryId,
      name: (pb ?? pa)?.name ?? UNCATEGORIZED,
      periodA: pa,
      periodB: pb,
      delta: { totalCents, totalPct: pct(totalCents, pa?.totalCents ?? 0) },
    };
  });
  categories.sort(
    (x, y) =>
      Math.abs(y.delta.totalCents) - Math.abs(x.delta.totalCents) ||
      x.name.localeCompare(y.name),
  );
  return {
    totalsDelta: {
      incomeCents: b.totals.incomeCents - a.totals.incomeCents,
      expenseCents: b.totals.expenseCents - a.totals.expenseCents,
      netCents: b.totals.netCents - a.totals.netCents,
      expensePct: pct(
        b.totals.expenseCents - a.totals.expenseCents,
        a.totals.expenseCents,
      ),
    },
    categories,
  };
}

type LedgerSide = LedgerResponse["income"];

/**
 * Money in and money out by category for the ledger report (M10). Rows with no category, or with
 * a category that no longer exists, land in "Uncategorized". Transfers are left out. Refunds
 * lower the money-out side and are not counted as rows of it.
 */
export function ledgerSides(
  rows: readonly ReportRow[],
  names: CategoryNames,
): { income: LedgerSide; expense: LedgerSide } {
  const side = (type: "income" | "expense"): LedgerSide => {
    const groups = new Map<
      string | null,
      { totalCents: number; count: number }
    >();
    let totalCents = 0;
    let count = 0;
    for (const r of rows) {
      if (categoryKindOf(r.type) !== type) continue;
      const key =
        r.categoryId !== null && names.has(r.categoryId) ? r.categoryId : null;
      const g = groups.get(key) ?? { totalCents: 0, count: 0 };
      const cents =
        type === "income" ? r.amountCents : SPEND_SIGN[r.type] * r.amountCents;
      const purchases = r.type === type ? 1 : 0;
      g.totalCents += cents;
      g.count += purchases;
      groups.set(key, g);
      totalCents += cents;
      count += purchases;
    }
    const categories = [...groups].map(([categoryId, g]) => ({
      categoryId,
      name: nameOf(categoryId, names),
      ...g,
    }));
    categories.sort(
      (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
    );
    return { totalCents, count, categories };
  };
  return { income: side("income"), expense: side("expense") };
}
