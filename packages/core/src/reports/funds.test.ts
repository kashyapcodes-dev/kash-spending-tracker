import { describe, expect, it } from "vitest";
import type { LedgerType } from "@kash/contract";
import { fundFigures, type Fund, type FundRow } from "./funds";

const FUND: Fund = {
  categoryId: "travel",
  account: {
    id: "savings",
    openingBalanceCents: 0,
    openingDate: "2026-01-01",
  },
  startDate: "2026-01-01",
  monthlyTargetCents: 75_000,
};

const row = (
  type: LedgerType,
  amountCents: number,
  date: string,
  accountId: string,
  toAccountId: string | null = null,
  categoryId: string | null = null,
): FundRow => ({
  type,
  amountCents,
  date,
  accountId,
  toAccountId,
  categoryId,
});
const move = (cents: number, date: string, from: string, to: string) =>
  row("transfer", cents, date, from, to);
const trip = (cents: number, date: string, from = "card") =>
  row("expense", cents, date, from, null, "travel");
const refund = (cents: number, date: string, to = "card") =>
  row("refund", cents, date, to, null, "travel");

const monthly = [1, 2, 3, 4, 5, 6].map(m =>
  move(75_000, `2026-0${m}-01`, "checking", "savings"),
);
const ac3 = [
  ...monthly,
  trip(80_000, "2026-06-10"),
  trip(40_000, "2026-06-10"),
];
const moveBack = move(120_000, "2026-06-20", "savings", "checking");
const payCard = move(120_000, "2026-06-25", "checking", "card");
const ac4 = [...ac3, moveBack];

/** [balance, owed back, available, spent, set aside] */
const figures = (rows: FundRow[], fund = FUND, year: number | null = null) => {
  const f = fundFigures(fund, rows, year);
  return [
    f.balanceCents,
    f.owedBackCents,
    f.availableCents,
    f.spentCents,
    f.setAsideCents,
  ];
};

describe("the spec's worked sequence", () => {
  it("AC-2 monthly moves are saving, not spending", () => {
    expect(figures(monthly)).toEqual([450_000, 0, 450_000, 0, 450_000]);
  });
  it("AC-3 card spending is owed back", () => {
    expect(figures(ac3)).toEqual([450_000, 120_000, 330_000, 120_000, 450_000]);
  });
  it("AC-4 moving the money back clears what is owed", () => {
    expect(figures(ac4)).toEqual([330_000, 0, 330_000, 120_000, 450_000]);
  });
  it("AC-5 paying the card changes nothing", () => {
    expect(figures([...ac4, payCard])).toEqual(figures(ac4));
  });
  it("AC-6 money moved out early is not owed back twice", () => {
    const rows = [
      ...monthly,
      move(50_000, "2026-06-05", "savings", "checking"),
      trip(120_000, "2026-06-10"),
    ];
    expect(figures(rows)[2]).toBe(450_000 - 170_000);
  });
  it("AC-7 moving more than owed is not credited later", () => {
    const out = [...ac3, move(150_000, "2026-06-20", "savings", "checking")];
    expect(figures(out).slice(0, 3)).toEqual([300_000, 0, 300_000]);
    expect(figures([...out, trip(10_000, "2026-06-21")])[1]).toBe(10_000);
  });
  it("AC-8 same-day charge and move out settle in either entry order", () => {
    const charge = trip(120_000, "2026-06-10");
    const out = move(120_000, "2026-06-10", "savings", "checking");
    expect(figures([...monthly, charge, out])[1]).toBe(0);
    expect(figures([...monthly, out, charge])[1]).toBe(0);
  });
  it("AC-9 a purchase paid from the fund counts once", () => {
    const rows = [...ac3, trip(30_000, "2026-06-11", "savings")];
    expect(figures(rows)).toEqual([
      420_000, 120_000, 300_000, 150_000, 450_000,
    ]);
  });
  it("AC-10 available goes negative when overspent", () => {
    const rows = [...monthly, trip(500_000, "2026-06-10")];
    expect(figures(rows).slice(1, 3)).toEqual([500_000, -50_000]);
  });
  it("AC-11 a refund to the card lowers spent and owed back", () => {
    expect(figures([...ac3, refund(40_000, "2026-06-12")])).toEqual([
      450_000, 80_000, 370_000, 80_000, 450_000,
    ]);
  });
  it("AC-12 a refund after payback raises available only once moved in", () => {
    const rows = [...ac4, refund(40_000, "2026-06-22")];
    expect(figures(rows)).toEqual([330_000, 0, 330_000, 80_000, 450_000]);
    const moved = move(40_000, "2026-06-23", "checking", "savings");
    expect(figures([...rows, moved])).toEqual([
      370_000, 0, 370_000, 80_000, 490_000,
    ]);
  });
});

describe("AC-22 a refund into the fund account", () => {
  const refunded = [...ac3, refund(40_000, "2026-06-12", "savings")];

  it("raises the balance only, then the move back and card payment work out", () => {
    const steps = [
      [490_000, 120_000, 370_000, 80_000, 450_000],
      [370_000, 0, 370_000, 80_000, 450_000],
      [370_000, 0, 370_000, 80_000, 450_000],
    ];
    expect([
      figures(refunded),
      figures([...refunded, moveBack]),
      figures([...refunded, moveBack, payCard]),
    ]).toEqual(steps);
  });

  it("moving only 800 back leaves 400 owed and the same available", () => {
    const partial = move(80_000, "2026-06-20", "savings", "checking");
    expect(figures([...refunded, partial]).slice(0, 3)).toEqual([
      410_000, 40_000, 370_000,
    ]);
  });

  it("does not take part in the order of a same-day move out", () => {
    const rows = [
      ...ac3,
      move(80_000, "2026-06-20", "savings", "checking"),
      refund(40_000, "2026-06-20", "savings"),
    ];
    expect(figures(rows)[1]).toBe(40_000);
  });

  it("of a purchase paid from the fund nets to nothing", () => {
    const rows = [
      ...ac3,
      trip(30_000, "2026-06-11", "savings"),
      refund(30_000, "2026-06-13", "savings"),
    ];
    expect(figures(rows)).toEqual(figures(ac3));
  });
});

describe("AC-13 AC-14 AC-15 dates and years", () => {
  it("AC-13 the order rows arrive in does not matter", () => {
    const rows = [
      ...ac3,
      refund(40_000, "2026-06-12", "savings"),
      moveBack,
      payCard,
      trip(5_000, "2026-06-26"),
    ];
    const rotated = [...rows.slice(5), ...rows.slice(0, 5)];
    for (const shuffled of [[...rows].reverse(), rotated])
      expect(figures(shuffled)).toEqual(figures(rows));
  });

  const opened: Fund = {
    ...FUND,
    account: {
      id: "savings",
      openingBalanceCents: 100_000,
      openingDate: "2026-03-01",
    },
  };
  const history = [
    // Before the opening date: already inside the opening balance.
    move(5_000, "2026-02-01", "checking", "savings"),
    move(7_000, "2026-03-10", "checking", "savings"),
    trip(1_000, "2026-03-15"),
    row("income", 9_000, "2026-05-01", "savings"),
  ];

  it.each([
    ["before", "2026-01-01", 1_000],
    ["on", "2026-03-01", 1_000],
    ["after", "2026-04-01", 0],
  ])("AC-14 a start date %s the opening date", (_, startDate, spent) => {
    expect(figures(history, { ...opened, startDate })).toEqual([
      116_000,
      spent,
      116_000 - spent,
      spent,
      116_000,
    ]);
  });

  it("AC-15 a year shows its own flows and its end position; owed back carries over", () => {
    const rows = [
      move(50_000, "2025-03-01", "checking", "savings"),
      trip(10_000, "2025-04-01"),
      move(20_000, "2026-03-01", "checking", "savings"),
      trip(3_000, "2026-04-01"),
      move(1_000, "2027-01-01", "checking", "savings"),
      trip(500, "2027-01-02"),
    ];
    const fund = { ...FUND, startDate: "2025-01-01" };
    const opening = { ...fund.account, openingDate: "2025-01-01" };
    const f = { ...fund, account: opening };
    expect(figures(rows, f, 2025)).toEqual([
      50_000, 10_000, 40_000, 10_000, 50_000,
    ]);
    expect(figures(rows, f, 2026)).toEqual([
      70_000, 13_000, 57_000, 3_000, 20_000,
    ]);
    expect(figures(rows, f)).toEqual([71_000, 13_500, 57_500, 13_500, 71_000]);
    // Before the start date there is nothing yet.
    expect(figures(rows, f, 2024)).toEqual([0, 0, 0, 0, 0]);
  });

  it("AC-15 planned is twelve months of the target, for a year only", () => {
    expect(fundFigures(FUND, ac4, 2026)).toMatchObject({
      plannedCents: 900_000,
      setAsideCents: 450_000,
      spentCents: 120_000,
      availableCents: 330_000,
    });
    expect(fundFigures(FUND, ac4, null).plannedCents).toBeNull();
    const untargeted = { ...FUND, monthlyTargetCents: null };
    expect(fundFigures(untargeted, ac4, 2026).plannedCents).toBeNull();
  });
});
