/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
/** Savings funds (issue 21, ADR-0019): linking a category to the account that pays for it. */
import { describe, expect, it } from "vitest";
import {
  call,
  createBudgetFor,
  createUser,
  inviteAndAccept,
  seedAccount,
  seedCategory,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

const patch = (
  u: TestUser,
  categoryId: string,
  body: object,
  budgetId = u.budgetId,
) =>
  call<any>("updateCategory", {
    user: u,
    params: { budgetId, categoryId },
    body,
  });

const link = (u: TestUser, categoryId: string, accountId: string) =>
  patch(u, categoryId, { fund: { accountId } });

const fundOf = async (u: TestUser, categoryId: string) =>
  (
    await call<any>("listCategories", {
      user: u,
      params: { budgetId: u.budgetId },
    })
  ).body.items.find((c: any) => c.id === categoryId)?.fund;

const updateAccount = (u: TestUser, accountId: string, body: object) =>
  call<any>("updateAccount", {
    user: u,
    params: { budgetId: u.budgetId, accountId },
    body,
  });

async function setup(label: string) {
  const u = await createUser(label);
  const travel = await seedCategory(u, u.budgetId, "Travel");
  const savings = await seedAccount(u, u.budgetId, {
    name: "Travel savings",
    openingDate: "2026-01-01",
  });
  return { u, travel, savings };
}

describe("AC-1 link a category to its fund account", () => {
  it.each(["savings", "checking", "cash"] as const)(
    "links a %s account; the start date defaults to the opening date",
    async kind => {
      const { u, travel } = await setup(`fund-${kind}`);
      const account = await seedAccount(u, u.budgetId, {
        kind,
        openingDate: "2026-03-07",
      });
      expect(travel.fund).toBeNull();
      const r = await link(u, travel.id, account.id);
      expect(r.status).toBe(200);
      const fund = { accountId: account.id, startDate: "2026-03-07" };
      expect(r.body.fund).toEqual(fund);
      expect(await fundOf(u, travel.id)).toEqual(fund);
    },
  );

  it("saves a chosen start date, changes it, and leaves the link alone otherwise", async () => {
    const { u, travel, savings } = await setup("fund-date");
    const fund = { accountId: savings.id, startDate: "2026-06-15" };
    const r = await patch(u, travel.id, { fund });
    expect(r.body.fund).toEqual(fund);
    const renamed = await patch(u, travel.id, { name: "Trips" });
    expect(renamed.body).toMatchObject({ name: "Trips", fund });
    const moved = await patch(u, travel.id, {
      fund: { accountId: savings.id, startDate: "2026-01-01" },
    });
    expect(moved.body.fund.startDate).toBe("2026-01-01");
  });

  it("does not count the link as a transaction", async () => {
    const { u, travel, savings } = await setup("fund-count");
    await seedTransaction(u, u.budgetId, { categoryId: travel.id });
    const r = await link(u, travel.id, savings.id);
    expect(r.body.transactionCount).toBe(1);
  });
});

describe("AC-17 refusals change nothing", () => {
  const refused = async (
    u: TestUser,
    categoryId: string,
    accountId: string,
    status: number,
  ) => {
    const before = await snapshot(u.budgetId);
    const r = await patch(u, categoryId, {
      name: "Renamed by a refused request",
      fund: { accountId },
    });
    expect(r.status).toBe(status);
    expect(await snapshot(u.budgetId)).toEqual(before);
  };

  it("a credit account", async () => {
    const { u, travel } = await setup("fund-credit");
    const card = await seedAccount(u, u.budgetId, { kind: "credit" });
    await refused(u, travel.id, card.id, 422);
  });

  it("an account of another budget", async () => {
    const { u, travel } = await setup("fund-foreign");
    const other = await createBudgetFor(u);
    const theirs = await seedAccount(u, other.id);
    await refused(u, travel.id, theirs.id, 422);
  });

  it("an inactive account", async () => {
    const { u, travel, savings } = await setup("fund-inactive");
    await updateAccount(u, savings.id, { isActive: false });
    await refused(u, travel.id, savings.id, 422);
  });

  it("an income category", async () => {
    const { u, savings } = await setup("fund-income");
    const pay = await seedCategory(u, u.budgetId, "Pay", "income");
    await refused(u, pay.id, savings.id, 422);
  });

  it("an account that already funds another category", async () => {
    const { u, travel, savings } = await setup("fund-taken");
    await link(u, travel.id, savings.id);
    const car = await seedCategory(u, u.budgetId, "Car");
    await refused(u, car.id, savings.id, 409);
  });

  it("a linked account cannot become a credit account", async () => {
    const { u, travel, savings } = await setup("fund-to-credit");
    await link(u, travel.id, savings.id);
    const before = await snapshot(u.budgetId);
    const r = await updateAccount(u, savings.id, {
      name: "Card",
      kind: "credit",
    });
    expect(r.status).toBe(409);
    expect(await snapshot(u.budgetId)).toEqual(before);
    expect(
      (await updateAccount(u, savings.id, { kind: "checking" })).status,
    ).toBe(200);
    await patch(u, travel.id, { fund: null });
    expect(
      (await updateAccount(u, savings.id, { kind: "credit" })).status,
    ).toBe(200);
  });
});

describe("AC-18 unlink, relink and deletes", () => {
  const money = async (u: TestUser) => {
    const s = await snapshot(u.budgetId);
    return { transactions: s.transactions, accounts: s.accounts };
  };

  it("unlinking and relinking leave transactions and accounts as they were", async () => {
    const { u, travel, savings } = await setup("fund-unlink");
    await seedTransaction(u, u.budgetId, {
      categoryId: travel.id,
      accountId: savings.id,
    });
    const before = await money(u);
    await link(u, travel.id, savings.id);
    const unlinked = await patch(u, travel.id, { fund: null });
    expect(unlinked.body.fund).toBeNull();
    expect(await fundOf(u, travel.id)).toBeNull();
    expect((await link(u, travel.id, savings.id)).body.fund).not.toBeNull();
    expect(await money(u)).toEqual(before);
  });

  it("linking another account replaces the link and frees the old account", async () => {
    const { u, travel, savings } = await setup("fund-relink");
    const other = await seedAccount(u, u.budgetId);
    await link(u, travel.id, savings.id);
    expect((await link(u, travel.id, other.id)).body.fund.accountId).toBe(
      other.id,
    );
    const car = await seedCategory(u, u.budgetId, "Car");
    expect((await link(u, car.id, savings.id)).status).toBe(200);
  });

  it("deleting the category or the account removes the link", async () => {
    const { u, travel, savings } = await setup("fund-delete");
    await link(u, travel.id, savings.id);
    await call("deleteCategory", {
      user: u,
      params: { budgetId: u.budgetId, categoryId: travel.id },
    });
    const car = await seedCategory(u, u.budgetId, "Car");
    expect((await link(u, car.id, savings.id)).status).toBe(200);
    const gone = await call("deleteAccount", {
      user: u,
      params: { budgetId: u.budgetId, accountId: savings.id },
    });
    expect(gone.status).toBe(204);
    expect(await fundOf(u, car.id)).toBeNull();
  });

  it("deactivating the account keeps the link, and its start date can still change", async () => {
    const { u, travel, savings } = await setup("fund-deactivate");
    await link(u, travel.id, savings.id);
    await updateAccount(u, savings.id, { isActive: false });
    expect(await fundOf(u, travel.id)).toMatchObject({ accountId: savings.id });
    const r = await patch(u, travel.id, {
      fund: { accountId: savings.id, startDate: "2026-02-01" },
    });
    expect(r.status).toBe(200);
    expect(r.body.fund.startDate).toBe("2026-02-01");
  });
});

describe("AC-19 authorization of the category PATCH with a fund", () => {
  it("a non-member gets 404 and a viewer 403, with nothing changed", async () => {
    const { u, travel, savings } = await setup("fund-authz");
    const outsider = await createUser("fund-outsider");
    const viewer = await createUser("fund-viewer");
    await inviteAndAccept(u, u.budgetId, viewer, "viewer");
    const before = await snapshot(u.budgetId);
    for (const fund of [{ accountId: savings.id }, null]) {
      const body = { fund };
      expect((await patch(outsider, travel.id, body, u.budgetId)).status).toBe(
        404,
      );
      expect((await patch(viewer, travel.id, body, u.budgetId)).status).toBe(
        403,
      );
    }
    expect(await snapshot(u.budgetId)).toEqual(before);
  });
});

// ---------- figures (AC-2 to AC-16, AC-22) ----------

type Row = Parameters<typeof seedTransaction>[2];

const report = (u: TestUser, year?: number, budgetId = u.budgetId) =>
  call<any>("reportFunds", {
    user: u,
    params: { budgetId },
    query: year === undefined ? {} : { year: String(year) },
  });

/** Checking, Travel savings and a card, all empty, with Travel linked and targeted at $750. */
async function travelFund(label: string) {
  const { u, travel, savings } = await setup(label);
  const account = async (kind: "checking" | "credit") =>
    (await seedAccount(u, u.budgetId, { kind, name: kind })).id;
  const checking = await account("checking");
  const card = await account("credit");
  await call("setCategoryTarget", {
    user: u,
    params: { budgetId: u.budgetId, categoryId: travel.id },
    body: { amountCents: 75_000 },
  });
  await link(u, travel.id, savings.id);

  const move = (
    amountCents: number,
    date: string,
    accountId: string,
    toAccountId: string,
  ) =>
    ({ type: "transfer", amountCents, date, accountId, toAccountId }) as const;
  const trip = (amountCents: number, date: string, accountId = card) =>
    ({
      type: "expense",
      amountCents,
      date,
      accountId,
      categoryId: travel.id,
    }) as const;
  const refund = (amountCents: number, date: string, accountId = card) =>
    ({ ...trip(amountCents, date, accountId), type: "refund" }) as const;
  const add = async (...rows: Row[]) => {
    const made = [];
    for (const r of rows) made.push(await seedTransaction(u, u.budgetId, r));
    return made;
  };
  const monthly = () =>
    add(
      ...[1, 2, 3, 4, 5, 6].map(m =>
        move(75_000, `2026-0${m}-01`, checking, savings.id),
      ),
    );
  /** [balance, owed back, available, spent, set aside] */
  const figures = async (year?: number) => {
    const r = await report(u, year);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const f = r.body.funds[0];
    return [
      f.balanceCents,
      f.owedBackCents,
      f.availableCents,
      f.spentCents,
      f.setAsideCents,
    ];
  };
  const spending = async (month: number) =>
    (
      await call<any>("reportSummary", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { from: `2026-0${month}-01`, to: `2026-0${month}-28` },
      })
    ).body.totals;
  const ids = { checking, card, savings: savings.id, travel: travel.id };
  return { u, ids, move, trip, refund, add, monthly, figures, spending };
}

describe("AC-2 to AC-5, AC-15 the worked example through the API", () => {
  it("shows each step's figures and counts only purchases as spending", async () => {
    const t = await travelFund("fund-example");
    const { checking, savings, card, travel } = t.ids;
    await t.monthly();
    expect(await t.figures()).toEqual([450_000, 0, 450_000, 0, 450_000]);
    for (const m of [1, 2, 3, 4, 5])
      expect(await t.spending(m)).toMatchObject({ expenseCents: 0 });

    await t.add(t.trip(80_000, "2026-06-10"), t.trip(40_000, "2026-06-10"));
    expect(await t.figures()).toEqual([
      450_000, 120_000, 330_000, 120_000, 450_000,
    ]);
    expect(await t.spending(6)).toMatchObject({ expenseCents: 120_000 });

    await t.add(t.move(120_000, "2026-06-20", savings, checking));
    const afterMove = [330_000, 0, 330_000, 120_000, 450_000];
    expect(await t.figures()).toEqual(afterMove);

    await t.add(t.move(120_000, "2026-06-25", checking, card));
    expect(await t.figures()).toEqual(afterMove);
    expect(await t.spending(6)).toMatchObject({
      expenseCents: 120_000,
      incomeCents: 0,
    });

    const year = await report(t.u, 2026);
    expect(year.body).toEqual({
      year: 2026,
      funds: [
        {
          categoryId: travel,
          categoryName: "Travel",
          accountId: savings,
          startDate: "2026-01-01",
          plannedCents: 900_000,
          setAsideCents: 450_000,
          spentCents: 120_000,
          balanceCents: 330_000,
          owedBackCents: 0,
          availableCents: 330_000,
        },
      ],
    });
    const all = await report(t.u);
    expect(all.body.year).toBeNull();
    expect(all.body.funds[0]).toMatchObject({ plannedCents: null });
    expect(await t.figures(2025)).toEqual([0, 0, 0, 0, 0]);
  });

  it("AC-22 a refund into the fund account counts once", async () => {
    const t = await travelFund("fund-refund-in");
    const { checking, savings, card } = t.ids;
    await t.monthly();
    await t.add(t.trip(80_000, "2026-06-10"), t.trip(40_000, "2026-06-10"));
    await t.add(t.refund(40_000, "2026-06-12", savings));
    expect(await t.figures()).toEqual([
      490_000, 120_000, 370_000, 80_000, 450_000,
    ]);
    expect(await t.spending(6)).toMatchObject({
      expenseCents: 80_000,
      incomeCents: 0,
    });
    const done = [370_000, 0, 370_000, 80_000, 450_000];
    await t.add(t.move(120_000, "2026-06-20", savings, checking));
    expect(await t.figures()).toEqual(done);
    await t.add(t.move(120_000, "2026-06-25", checking, card));
    expect(await t.figures()).toEqual(done);
  });
});

describe("AC-13 changes give what a fresh entry would", () => {
  it("edit, delete, backdate and recategorise", async () => {
    const t = await travelFund("fund-changes");
    const { checking, savings, travel } = t.ids;
    const food = (await seedCategory(t.u, t.u.budgetId, "Food")).id;
    await t.monthly();
    const [hotel, flight, out, extra] = await t.add(
      t.trip(70_000, "2026-06-10"),
      t.trip(40_000, "2026-06-10"),
      t.move(100_000, "2026-06-20", savings, checking),
      t.trip(5_000, "2026-06-11"),
    );
    const edit = (transactionId: string, body: object) =>
      call("updateTransaction", {
        user: t.u,
        params: { budgetId: t.u.budgetId, transactionId },
        body,
      });
    await edit(hotel!.id, { amountCents: 80_000 });
    await edit(out!.id, { date: "2026-06-05" });
    await edit(flight!.id, { categoryId: food });
    await call("deleteTransaction", {
      user: t.u,
      params: { budgetId: t.u.budgetId, transactionId: extra!.id },
    });

    const fresh = await travelFund("fund-fresh");
    await fresh.monthly();
    await fresh.add(
      fresh.move(100_000, "2026-06-05", fresh.ids.savings, fresh.ids.checking),
      fresh.trip(80_000, "2026-06-10"),
    );
    expect(await t.figures()).toEqual(await fresh.figures());
    expect(await t.figures(2026)).toEqual(await fresh.figures(2026));
    await edit(flight!.id, { categoryId: travel });
    expect((await t.figures())[3]).toBe(120_000);
  });
});

describe("AC-14 AC-18 AC-19 the report and the link", () => {
  it("AC-14 spending before the start date stays out of the fund only", async () => {
    const t = await travelFund("fund-before");
    await t.add(t.trip(9_000, "2025-12-31"));
    expect(await t.figures()).toEqual([0, 0, 0, 0, 0]);
    const summary = await call<any>("reportSummary", {
      user: t.u,
      params: { budgetId: t.u.budgetId },
      query: { from: "2025-12-01", to: "2025-12-31" },
    });
    expect(summary.body.totals.expenseCents).toBe(9_000);
  });

  it("AC-18 unlinking removes the figures and relinking recomputes them", async () => {
    const t = await travelFund("fund-report-unlink");
    await t.monthly();
    await t.add(t.trip(80_000, "2026-06-10"));
    const before = (await report(t.u)).body;
    await patch(t.u, t.ids.travel, { fund: null });
    expect((await report(t.u)).body.funds).toEqual([]);
    await link(t.u, t.ids.travel, t.ids.savings);
    expect((await report(t.u)).body).toEqual(before);
  });

  it("lists funds by category name", async () => {
    const t = await travelFund("fund-sorted");
    const car = await seedCategory(t.u, t.u.budgetId, "car");
    await link(t.u, car.id, t.ids.checking);
    const r = await report(t.u);
    expect(r.body.funds.map((f: any) => f.categoryName)).toEqual([
      "car",
      "Travel",
    ]);
  });

  it("AC-19 a viewer can read it and a non-member gets 404", async () => {
    const t = await travelFund("fund-report-authz");
    const outsider = await createUser("fund-report-outsider");
    const viewer = await createUser("fund-report-viewer");
    await inviteAndAccept(t.u, t.u.budgetId, viewer, "viewer");
    expect((await report(viewer, 2026, t.u.budgetId)).status).toBe(200);
    expect((await report(outsider, 2026, t.u.budgetId)).status).toBe(404);
  });
});
