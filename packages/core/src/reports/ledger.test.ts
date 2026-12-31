/** M10 unit tests: the shared ledger rules and the reports that use them. */
import { describe, expect, it } from "vitest";
import {
  accountBalance,
  flowTotals,
  ledgerResult,
  legsOf,
  newTransactionSchema,
  transactionShapeIssues,
  type LedgerRow,
} from "@kash/contract";
import {
  compare,
  ledgerSides,
  summarize,
  summarizePeriod,
  type ReportRow,
} from "./aggregate";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
let n = 0;
const row = (
  type: ReportRow["type"],
  amountCents: number,
  date = "2026-11-05",
  categoryId: string | null = null,
): ReportRow => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  type,
  name: `${type}-${n}`,
  amountCents,
  date,
  categoryId,
});
const names = new Map([
  ["food", "Food"],
  ["salary", "Salary"],
]);
const range = { from: "2026-11-01", to: "2026-11-30" };

const base = [
  row("income", 300_000, "2026-11-01", "salary"),
  row("expense", 12_345, "2026-11-02", "food"),
  row("expense", 655, "2026-11-03"),
];
const withTransfers = [
  ...base,
  row("transfer", 50_000, "2026-11-04"),
  row("transfer", 1, "2026-11-05"),
];

describe("M10-U-1 transfers are excluded from income, expense and net", () => {
  it("flowTotals", () => {
    expect(flowTotals(withTransfers)).toEqual(flowTotals(base));
    expect(flowTotals(withTransfers)).toEqual({
      incomeCents: 300_000,
      expenseCents: 13_000,
      netCents: 287_000,
      result: "surplus",
    });
  });

  it("summarize (aggregate.ts)", () => {
    const a = summarize(base, range, names);
    const b = summarize(withTransfers, range, names);
    expect(b).toEqual(a);
    expect(b.totals.expenseCount).toBe(2);
    expect(b.categories.map(c => c.name)).toEqual(["Food", "Uncategorized"]);
  });

  it("summarize with an excluded category still ignores transfers", () => {
    const s = summarize(withTransfers, range, names, ["food"]);
    expect(s.totals).toMatchObject({
      expenseCents: 655,
      netCents: 299_345,
      excludedExpenseCount: 1,
      expenseCount: 1,
    });
  });

  it("summarizePeriod and compare", () => {
    const a = summarizePeriod(base, range, names);
    const b = summarizePeriod(withTransfers, range, names);
    expect(b).toEqual(a);
    expect(b.totals.incomeCount).toBe(1);
    expect(b.totals.expenseCount).toBe(2);
    expect(b.topExpenses.every(t => t.amountCents !== 50_000)).toBe(true);
    const cmp = compare(summarizePeriod([], range, names), b);
    expect(cmp.totalsDelta).toMatchObject({
      incomeCents: 300_000,
      expenseCents: 13_000,
      netCents: 287_000,
    });
  });

  it("ledgerSides groups by category with Uncategorized buckets and skips transfers", () => {
    const s = ledgerSides(
      [
        ...withTransfers,
        row("income", 100, "2026-11-06"),
        row("expense", 1_000, "2026-11-07", "deleted-category"),
      ],
      names,
    );
    expect(s.income).toEqual({
      totalCents: 300_100,
      count: 2,
      categories: [
        { categoryId: "salary", name: "Salary", totalCents: 300_000, count: 1 },
        { categoryId: null, name: "Uncategorized", totalCents: 100, count: 1 },
      ],
    });
    expect(s.expense.totalCents).toBe(14_000);
    expect(s.expense.categories).toEqual([
      { categoryId: "food", name: "Food", totalCents: 12_345, count: 1 },
      { categoryId: null, name: "Uncategorized", totalCents: 1_655, count: 2 },
    ]);
  });
});

describe("M10-U-2 result", () => {
  it.each([
    [1, "surplus"],
    [287_000, "surplus"],
    [-1, "deficit"],
    [-50_000, "deficit"],
    [0, "even"],
  ] as const)("net %i is %s", (net, result) => {
    expect(ledgerResult(net)).toBe(result);
  });

  it("summaries carry it", () => {
    expect(summarize(base, range, names).totals.result).toBe("surplus");
    expect(
      summarizePeriod([row("expense", 5)], range, names).totals.result,
    ).toBe("deficit");
    expect(summarize([], range, names).totals.result).toBe("even");
  });
});

const lrow = (
  type: LedgerRow["type"],
  amountCents: number,
  accountId: string,
  date: string,
  toAccountId: string | null = null,
): LedgerRow => ({ type, amountCents, accountId, toAccountId, date });

describe("M10-U-3 balance = opening + income - expense + transfers in - transfers out", () => {
  const checking = {
    id: A,
    openingBalanceCents: 10_000,
    openingDate: "2026-11-01",
  };
  const card = {
    id: B,
    openingBalanceCents: -2_500,
    openingDate: "2026-11-01",
  };
  const rows = [
    lrow("income", 100_000, A, "2026-11-01"),
    lrow("expense", 3_000, A, "2026-11-02"),
    lrow("expense", 40_000, B, "2026-11-03"),
    lrow("transfer", 20_000, A, "2026-11-04", B),
    lrow("transfer", 5_000, B, "2026-11-05", A),
    lrow("expense", 999, A, "2026-10-31"), // before the opening date: already in the opening balance
    lrow("expense", 1_234, A, "2026-12-01"),
  ];

  it("follows the formula", () => {
    expect(accountBalance(checking, rows, "2026-11-30")).toBe(
      10_000 + 100_000 - 3_000 + 5_000 - 20_000,
    );
    // Credit accounts may go negative: money owed.
    expect(accountBalance(card, rows, "2026-11-30")).toBe(
      -2_500 - 40_000 + 20_000 - 5_000,
    );
    expect(accountBalance(card, rows, "2026-11-30")).toBeLessThan(0);
  });

  it("respects asOf (inclusive) and includes everything without it", () => {
    expect(accountBalance(checking, rows, "2026-11-01")).toBe(110_000);
    expect(accountBalance(checking, rows, "2026-10-31")).toBe(10_000);
    expect(accountBalance(checking, rows)).toBe(92_000 - 1_234);
  });

  it("legs: one for income and expense, two for a transfer, none for a broken transfer", () => {
    expect(legsOf(lrow("income", 5, A, "2026-11-01"))).toEqual([
      { accountId: A, date: "2026-11-01", deltaCents: 5 },
    ]);
    expect(legsOf(lrow("transfer", 5, A, "2026-11-01", B))).toEqual([
      { accountId: A, date: "2026-11-01", deltaCents: -5 },
      { accountId: B, date: "2026-11-01", deltaCents: 5 },
    ]);
    expect(legsOf(lrow("transfer", 5, A, "2026-11-01"))).toEqual([]);
  });
});

describe("M10-U-4 the sum of balance changes over a range equals net", () => {
  // A deterministic pseudo-random ledger over three accounts.
  let seed = 42;
  const rand = (k: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % k;
  };
  const accounts = [A, B, C];
  const rows: LedgerRow[] = Array.from({ length: 400 }, () => {
    const type =
      (["income", "expense", "transfer"] as const)[rand(3)] ?? "income";
    const from = accounts[rand(3)] as string;
    const to = accounts.filter(x => x !== from)[rand(2)] as string;
    const day = String(1 + rand(28)).padStart(2, "0");
    return lrow(
      type,
      1 + rand(100_000),
      from,
      `2026-${rand(2) ? "10" : "11"}-${day}`,
      type === "transfer" ? to : null,
    );
  });

  it.each([
    ["2026-11-01", "2026-11-30"],
    ["2026-10-15", "2026-11-14"],
    ["2026-10-01", "2026-10-01"],
  ])("from %s to %s", (from, to) => {
    const opening = { openingBalanceCents: 7_777, openingDate: "2026-01-01" };
    const change = accounts.reduce(
      (s, id) =>
        s +
        accountBalance({ id, ...opening }, rows, to) -
        accountBalance(
          { id, ...opening },
          rows,
          // The day before `from`, by calendar arithmetic on the string (no time zone).
          new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000)
            .toISOString()
            .slice(0, 10),
        ),
      0,
    );
    const inRange = rows.filter(r => r.date >= from && r.date <= to);
    expect(change).toBe(flowTotals(inRange).netCents);
    // And transfers contributed nothing to that net.
    expect(flowTotals(inRange.filter(r => r.type !== "transfer"))).toEqual(
      flowTotals(inRange),
    );
  });
});

describe("M10-U-5 transfer validation", () => {
  const ok = {
    type: "transfer" as const,
    name: "Move",
    amountCents: 100,
    date: "2026-11-05",
    accountId: A,
    toAccountId: B,
  };

  it("accepts a well-formed transfer", () => {
    expect(transactionShapeIssues(ok)).toEqual([]);
    expect(newTransactionSchema.safeParse(ok).success).toBe(true);
  });

  it.each([
    ["the same account", { toAccountId: A }, "different account"],
    ["a category", { categoryId: C }, "no category"],
    ["a missing destination", { toAccountId: null }, "destination"],
    ["an undefined destination", { toAccountId: undefined }, "destination"],
  ])("rejects %s", (_n, over, message) => {
    const t = { ...ok, ...over };
    const issues = transactionShapeIssues(t);
    expect(issues.map(i => i.message).join(" ")).toContain(message);
    const parsed = newTransactionSchema.safeParse(t);
    expect(parsed.success).toBe(false);
  });

  it("rejects a destination on income or expense", () => {
    for (const type of ["income", "expense"] as const)
      expect(
        transactionShapeIssues({ type, accountId: A, toAccountId: B }),
      ).toEqual([
        {
          path: ["toAccountId"],
          message: "Only a transfer has a destination account",
        },
      ]);
  });
});
