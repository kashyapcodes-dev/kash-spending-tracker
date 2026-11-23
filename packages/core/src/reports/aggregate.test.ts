import { describe, expect, it } from "vitest";
import {
  compare,
  summarize,
  summarizePeriod,
  type ReportRow,
} from "./aggregate";

const names = new Map([
  ["g", "Groceries"],
  ["r", "Rent"],
  ["f", "Fun"],
]);
let n = 0;
const row = (
  type: "expense" | "income",
  amountCents: number,
  date: string,
  categoryId: string | null = null,
): ReportRow => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  type,
  name: `${type}-${n}`,
  amountCents,
  date,
  categoryId,
});

const rows = [
  row("income", 500_000, "2026-11-01"),
  row("expense", 120_000, "2026-11-01", "r"),
  row("expense", 4_321, "2026-11-02", "g"),
  row("expense", 1_000, "2026-11-03", "g"),
  row("expense", 2_500, "2026-11-03", "f"),
  row("expense", 999, "2026-11-04"),
];

describe("M1-U-4 summarize", () => {
  it("matches hand-computed totals", () => {
    const s = summarize(rows, { from: "2026-11-01", to: "2026-11-10" }, names);
    expect(s.range.days).toBe(10);
    expect(s.totals).toEqual({
      incomeCents: 500_000,
      expenseCents: 128_820,
      netCents: 371_180,
      result: "surplus",
      expenseCount: 5,
      excludedExpenseCount: 0,
      avgExpensePerDayCents: 12_882,
    });
    expect(
      s.categories.map(c => [c.name, c.totalCents, c.expenseCount]),
    ).toEqual([
      ["Rent", 120_000, 1],
      ["Groceries", 5_321, 2],
      ["Fun", 2_500, 1],
      ["Uncategorized", 999, 1],
    ]);
  });

  it("leaves excluded categories out of totals but still lists them", () => {
    const s = summarize(rows, { from: "2026-11-01", to: "2026-11-10" }, names, [
      "r",
    ]);
    expect(s.totals.expenseCents).toBe(8_820);
    expect(s.totals.expenseCount).toBe(4);
    expect(s.totals.excludedExpenseCount).toBe(1);
    expect(s.totals.netCents).toBe(500_000 - 8_820);
    expect(s.categories.find(c => c.name === "Rent")).toMatchObject({
      excluded: true,
      totalCents: 120_000,
    });
  });

  it("a one-day range averages to the total, not NaN", () => {
    const s = summarize(
      [row("expense", 1_234, "2026-11-05")],
      { from: "2026-11-05", to: "2026-11-05" },
      names,
    );
    expect(s.range.days).toBe(1);
    expect(s.totals.avgExpensePerDayCents).toBe(1_234);
  });

  it("handles no rows", () => {
    const s = summarize([], { from: "2026-11-01", to: "2026-11-30" }, names);
    expect(s.totals.expenseCents).toBe(0);
    expect(s.totals.avgExpensePerDayCents).toBe(0);
    expect(s.categories).toEqual([]);
  });
});

describe("M1-U-4 compare", () => {
  const a = summarizePeriod(
    [
      row("income", 1_000, "2026-10-01"),
      row("expense", 1_000, "2026-10-02", "g"),
      row("expense", 500, "2026-10-03", "f"),
    ],
    { from: "2026-10-01", to: "2026-10-31" },
    names,
  );
  const b = summarizePeriod(
    [
      row("expense", 3_000, "2026-11-02", "g"),
      row("expense", 200, "2026-11-03", "r"),
      row("expense", 700, "2026-11-04"),
      ...Array.from({ length: 12 }, (_, i) =>
        row("expense", 10 + i, "2026-11-05", "r"),
      ),
    ],
    { from: "2026-11-01", to: "2026-11-30" },
    names,
  );

  it("summarises a period", () => {
    expect(a.totals).toMatchObject({
      incomeCents: 1_000,
      expenseCents: 1_500,
      netCents: -500,
      incomeCount: 1,
      expenseCount: 2,
      avgExpenseCents: 750,
      avgIncomeCents: 1_000,
      days: 31,
      avgExpensePerDayCents: 48,
    });
    expect(a.topExpenses.map(e => e.amountCents)).toEqual([1_000, 500]);
    expect(b.topExpenses).toHaveLength(10);
    expect(b.topExpenses[0]?.amountCents).toBe(3_000);
  });

  it("computes deltas, null percentages and the category union", () => {
    const c = compare(a, b);
    expect(c.totalsDelta.incomeCents).toBe(-1_000);
    expect(c.totalsDelta.expenseCents).toBe(b.totals.expenseCents - 1_500);
    expect(c.totalsDelta.expensePct).toBeCloseTo(
      (b.totals.expenseCents - 1_500) / 1_500,
    );
    const byName = Object.fromEntries(c.categories.map(x => [x.name, x]));
    expect(byName["Groceries"]?.delta).toEqual({
      totalCents: 2_000,
      totalPct: 2,
    });
    expect(byName["Fun"]).toMatchObject({
      periodB: null,
      delta: { totalCents: -500, totalPct: -1 },
    });
    expect(byName["Rent"]).toMatchObject({
      periodA: null,
      delta: { totalPct: null },
    });
    expect(byName["Uncategorized"]?.delta.totalPct).toBeNull();
    const abs = c.categories.map(x => Math.abs(x.delta.totalCents));
    expect(abs).toEqual([...abs].sort((x, y) => y - x));
  });

  it("expensePct is null when period A has no expenses", () => {
    const empty = summarizePeriod(
      [],
      { from: "2026-10-01", to: "2026-10-31" },
      names,
    );
    expect(compare(empty, b).totalsDelta.expensePct).toBeNull();
  });
});
