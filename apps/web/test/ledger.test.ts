/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
/** M10 API tests: accounts, transfers, the ledger report, import into accounts, agent tools. */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { schema } from "@kash/db";
import { accountBalance, dashboardTemplates } from "@kash/contract";
import { AGENT_TOOLS, syncConnection } from "@kash/core";
import { fakeTx } from "@kash/integrations";
import {
  call,
  container,
  createUser,
  db,
  inviteAndAccept,
  PRESET_MAPPING,
  seedAccount,
  seedCategory,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

const TODAY = "2026-11-14";

const accountsOf = async (u: TestUser, budgetId = u.budgetId) =>
  (
    await call<any>("listAccounts", {
      user: u,
      params: { budgetId },
    })
  ).body.items as any[];

const createTx = (u: TestUser, items: object[], budgetId = u.budgetId) =>
  call<any>("createTransactions", {
    user: u,
    params: { budgetId },
    body: { items },
  });

const tx = (over: object = {}) => ({
  type: "expense",
  name: "Thing",
  amountCents: 1_000,
  date: "2026-11-05",
  ...over,
});

const ledger = (u: TestUser, from = "2026-11-01", to = "2026-11-30") =>
  call<any>("reportLedger", {
    user: u,
    params: { budgetId: u.budgetId },
    query: { from, to },
  });

describe("accounts", () => {
  it("a new budget has one default account; a transaction without accountId lands in it", async () => {
    const u = await createUser("acct-default");
    const list = await accountsOf(u);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: "Main",
      kind: "checking",
      isDefault: true,
      isActive: true,
      balanceCents: 0,
      openingBalanceCents: 0,
    });
    const r = await createTx(u, [tx()]);
    expect(r.status).toBe(201);
    expect(r.body.items[0]).toMatchObject({
      accountId: list[0].id,
      toAccountId: null,
    });
    // A row dated before a zero-balance account's opening date moves the date back.
    await createTx(u, [
      tx({ type: "income", date: "2020-01-02", amountCents: 5 }),
    ]);
    const [main] = await accountsOf(u);
    expect(main.openingDate).toBe("2020-01-02");
    expect(main.balanceCents).toBe(5 - 1_000);
  });

  it("create, duplicate name, rename, default moves, negative opening balance, asOf", async () => {
    const u = await createUser("acct-crud");
    const params = { budgetId: u.budgetId };
    const card = await call<any>("createAccount", {
      user: u,
      params,
      body: {
        name: "Visa",
        kind: "credit",
        openingBalanceCents: -25_000,
        openingDate: "2026-11-01",
      },
    });
    expect(card.status).toBe(201);
    expect(card.body).toMatchObject({
      isDefault: false,
      balanceCents: -25_000,
      transactionCount: 0,
    });
    expect(
      (
        await call("createAccount", {
          user: u,
          params,
          body: { name: "VISA", kind: "cash", openingDate: "2026-11-01" },
        })
      ).status,
    ).toBe(409);
    // Unknown fields are refused (strict body).
    expect(
      (
        await call("createAccount", {
          user: u,
          params,
          body: {
            name: "X",
            kind: "cash",
            openingDate: "2026-11-01",
            budgetId: u.budgetId,
          },
        })
      ).status,
    ).toBe(422);
    await createTx(u, [
      tx({ accountId: card.body.id, amountCents: 4_000, date: "2026-11-03" }),
      tx({ accountId: card.body.id, amountCents: 1_000, date: "2026-11-20" }),
    ]);
    const asOf = await call<any>("listAccounts", {
      user: u,
      params,
      query: { asOf: "2026-11-10" },
    });
    expect(
      asOf.body.items.find((a: any) => a.id === card.body.id).balanceCents,
    ).toBe(-29_000);
    const all = (await accountsOf(u)).find(a => a.id === card.body.id);
    expect(all).toMatchObject({ balanceCents: -30_000, transactionCount: 2 });

    const moved = await call<any>("updateAccount", {
      user: u,
      params: { ...params, accountId: card.body.id },
      body: { isDefault: true, name: "Visa card" },
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ isDefault: true, name: "Visa card" });
    const list = await accountsOf(u);
    expect(list.filter(a => a.isDefault).map(a => a.id)).toEqual([
      card.body.id,
    ]);
    // New rows now default to the card.
    const r = await createTx(u, [tx()]);
    expect(r.body.items[0].accountId).toBe(card.body.id);
    // isDefault: false is not a thing; choose another account instead.
    expect(
      (
        await call("updateAccount", {
          user: u,
          params: { ...params, accountId: card.body.id },
          body: { isDefault: false },
        })
      ).status,
    ).toBe(422);
  });

  it("M10-API-2 deleting an account with transactions, or the default, is refused", async () => {
    const u = await createUser("acct-delete");
    const params = { budgetId: u.budgetId };
    const [main] = await accountsOf(u);
    const used = await seedAccount(u, u.budgetId, { name: "Used" });
    const transferOnly = await seedAccount(u, u.budgetId, { name: "Dest" });
    const empty = await seedAccount(u, u.budgetId, { name: "Empty" });
    await createTx(u, [
      tx({ accountId: used.id }),
      tx({ type: "transfer", toAccountId: transferOnly.id }),
    ]);
    const del = (accountId: string) =>
      call<any>("deleteAccount", { user: u, params: { ...params, accountId } });
    const before = await snapshot(u.budgetId);
    for (const id of [main.id, used.id, transferOnly.id]) {
      const r = await del(id);
      expect(r.status).toBe(409);
    }
    expect((await del(main.id)).body.error.message).toMatch(/default/);
    expect((await del(used.id)).body.error.message).toMatch(/transactions/);
    expect(await snapshot(u.budgetId)).toEqual(before);
    expect((await del(empty.id)).status).toBe(204);
    expect((await accountsOf(u)).map(a => a.id)).not.toContain(empty.id);
    // The default cannot be deactivated; an inactive account takes no new rows.
    expect(
      (
        await call("updateAccount", {
          user: u,
          params: { ...params, accountId: main.id },
          body: { isActive: false },
        })
      ).status,
    ).toBe(409);
    await call("updateAccount", {
      user: u,
      params: { ...params, accountId: used.id },
      body: { isActive: false },
    });
    const refused = await createTx(u, [tx({ accountId: used.id })]);
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toMatch(/inactive/);
  });

  it("an editor manages accounts but only the owner deletes", async () => {
    const owner = await createUser("acct-owner");
    const editor = await createUser("acct-editor");
    await inviteAndAccept(owner, owner.budgetId, editor, "editor");
    const a = await call<any>("createAccount", {
      user: editor,
      params: { budgetId: owner.budgetId },
      body: { name: "Cash", kind: "cash", openingDate: "2026-11-01" },
    });
    expect(a.status).toBe(201);
    const p = { budgetId: owner.budgetId, accountId: a.body.id };
    expect(
      (await call("deleteAccount", { user: editor, params: p })).status,
    ).toBe(403);
    expect(
      (await call("deleteAccount", { user: owner, params: p })).status,
    ).toBe(204);
  });
});

describe("transfers and category kinds", () => {
  let u: TestUser;
  let main: any;
  let savings: any;
  let food: string;
  let salary: string;

  beforeAll(async () => {
    u = await createUser("xfer");
    [main] = await accountsOf(u);
    savings = await seedAccount(u, u.budgetId, { name: "Savings" });
    food = (await seedCategory(u, u.budgetId, "Food")).id;
    salary = (await seedCategory(u, u.budgetId, "Salary", "income")).id;
  });

  it("M10-U-5 (API) same account, a category, or no destination is refused", async () => {
    const before = await snapshot(u.budgetId);
    for (const over of [
      { type: "transfer", toAccountId: main.id }, // defaults to main as the source
      { type: "transfer", accountId: savings.id, toAccountId: savings.id },
      { type: "transfer", toAccountId: savings.id, categoryId: food },
      { type: "transfer" },
      { type: "expense", toAccountId: savings.id },
    ]) {
      const r = await createTx(u, [tx(over)]);
      expect(r.status, JSON.stringify(over)).toBe(422);
    }
    expect(await snapshot(u.budgetId)).toEqual(before);
  });

  it("M10-U-6 (API) a category's kind must match the transaction type", async () => {
    const before = await snapshot(u.budgetId);
    const wrong = [
      tx({ type: "income", categoryId: food }),
      tx({ type: "expense", categoryId: salary }),
    ];
    for (const item of wrong) {
      const r = await createTx(u, [item]);
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).toMatch(/kind/);
    }
    expect(await snapshot(u.budgetId)).toEqual(before);
    const ok = await createTx(u, [
      tx({ type: "income", categoryId: salary }),
      tx({ type: "expense", categoryId: food }),
    ]);
    expect(ok.status).toBe(201);
    // Changing an income row with an income category to an expense with it is refused too.
    const r = await call("updateTransaction", {
      user: u,
      params: { budgetId: u.budgetId, transactionId: ok.body.items[0].id },
      body: { type: "expense", categoryId: salary },
    });
    expect(r.status).toBe(422);
  });

  it("income categories are listed by kind", async () => {
    const r = await call<any>("listCategories", {
      user: u,
      params: { budgetId: u.budgetId },
      query: { kind: "income" },
    });
    expect(r.body.items.map((c: any) => [c.name, c.kind])).toEqual([
      ["Salary", "income"],
    ]);
    // Same name, other kind: allowed. Same name, same kind: 409.
    const both = await call("createCategory", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "food", kind: "income" },
    });
    expect(both.status).toBe(201);
    const dup = await call("createCategory", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "FOOD", kind: "expense" },
    });
    expect(dup.status).toBe(409);
    const missing = await call("createCategory", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "No kind" },
    });
    expect(missing.status).toBe(422);
  });

  it("a transfer can be listed by either account and edited into an expense", async () => {
    const r = await createTx(u, [
      tx({
        type: "transfer",
        name: "To savings",
        toAccountId: savings.id,
        amountCents: 7_000,
      }),
    ]);
    expect(r.status).toBe(201);
    const t = r.body.items[0];
    expect(t).toMatchObject({
      type: "transfer",
      accountId: main.id,
      toAccountId: savings.id,
      categoryId: null,
    });
    for (const accountId of [main.id, savings.id]) {
      const list = await call<any>("listTransactions", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { accountId, type: "transfer" },
      });
      expect(list.body.items.map((x: any) => x.id)).toContain(t.id);
    }
    const e = await call<any>("updateTransaction", {
      user: u,
      params: { budgetId: u.budgetId, transactionId: t.id },
      body: { type: "expense", categoryId: food },
    });
    expect(e.status).toBe(200);
    expect(e.body).toMatchObject({
      type: "expense",
      toAccountId: null,
      categoryId: food,
    });
    const back = await call<any>("updateTransaction", {
      user: u,
      params: { budgetId: u.budgetId, transactionId: t.id },
      body: { type: "transfer", toAccountId: savings.id },
    });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ type: "transfer", categoryId: null });
  });
});

describe("M10-API-1 widget net and report summary agree on data with transfers", () => {
  let u: TestUser;
  let main: any;
  let savings: any;
  let food: string;

  beforeAll(async () => {
    u = await createUser("parity");
    [main] = await accountsOf(u);
    savings = await seedAccount(u, u.budgetId, { name: "Savings" });
    food = (await seedCategory(u, u.budgetId, "Food")).id;
    const salary = (await seedCategory(u, u.budgetId, "Salary", "income")).id;
    const r = await createTx(u, [
      tx({
        type: "income",
        name: "Pay",
        amountCents: 250_001,
        categoryId: salary,
        date: "2026-11-01",
      }),
      tx({
        name: "Groceries",
        amountCents: 12_345,
        categoryId: food,
        date: "2026-11-02",
      }),
      tx({
        name: "Snack",
        amountCents: 99,
        date: "2026-11-03",
        accountId: savings.id,
      }),
      tx({
        type: "transfer",
        name: "Save",
        amountCents: 100_000,
        toAccountId: savings.id,
        date: "2026-11-04",
      }),
      tx({
        type: "transfer",
        name: "Back",
        amountCents: 3_333,
        accountId: savings.id,
        toAccountId: main.id,
        date: "2026-11-09",
      }),
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  const query = async (q: object) => {
    const r = await call<any>("queryWidgets", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { queries: [{ source: "transactions", ...q }], today: TODAY },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.results[0];
  };

  it("the classic template's numbers equal reports/summary to the cent", async () => {
    const classic = dashboardTemplates.find(t => t.id === "classic")!;
    const r = await call<any>("queryWidgets", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        queries: classic.doc.widgets.map(x => x.spec.query),
        today: TODAY,
        dateRange: classic.doc.dateRange,
      },
    });
    const summary = (
      await call<any>("reportSummary", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { from: "2026-11-01", to: "2026-11-30" },
      })
    ).body;
    const [income, expenses, count, net] = r.body.results;
    expect(summary.totals).toMatchObject({
      incomeCents: 250_001,
      expenseCents: 12_444,
      netCents: 237_557,
      result: "surplus",
      expenseCount: 2,
    });
    expect(income.series[0].value).toBe(summary.totals.incomeCents);
    expect(expenses.series[0].value).toBe(summary.totals.expenseCents);
    expect(count.series[0].value).toBe(summary.totals.expenseCount);
    expect(net.series[0].value).toBe(summary.totals.netCents);
    const compare = (
      await call<any>("reportCompare", {
        user: u,
        params: { budgetId: u.budgetId },
        query: {
          aFrom: "2026-10-01",
          aTo: "2026-10-31",
          bFrom: "2026-11-01",
          bTo: "2026-11-30",
        },
      })
    ).body;
    expect(compare.periodB.totals.netCents).toBe(summary.totals.netCents);
    expect(compare.periodB.totals.result).toBe("surplus");
    expect(compare.periodB.topExpenses.map((t: any) => t.name)).not.toContain(
      "Save",
    );
  });

  it("transfers are left out of sum, count, avg and rows unless asked for", async () => {
    const all = {
      groupBy: "none",
      filters: { dateRange: { preset: "this_month" } },
    };
    expect((await query({ ...all, measure: "count" })).series[0].value).toBe(3);
    expect((await query({ ...all, measure: "sum" })).series[0].value).toBe(
      250_001 + 12_444,
    );
    const rows = await query({ ...all, measure: "rows" });
    expect(rows.rows.map((r: any) => r.type)).not.toContain("transfer");
    const transfers = await query({
      groupBy: "none",
      measure: "sum",
      filters: { type: "transfer", dateRange: { preset: "this_month" } },
    });
    expect(transfers.series[0].value).toBe(103_333);
    // Transfers alone have no net.
    expect(
      (
        await query({
          groupBy: "none",
          measure: "net",
          filters: { type: "transfer", dateRange: { preset: "this_month" } },
        })
      ).series[0].value,
    ).toBe(0);
    const byType = await query({
      groupBy: "type",
      measure: "count",
      filters: { type: "transfer", dateRange: { preset: "this_month" } },
    });
    expect(byType.series).toEqual([
      { key: "transfer", label: "Transfer", value: 2 },
    ]);
  });

  it("accountId filter and groupBy account", async () => {
    const byAccount = await query({
      groupBy: "account",
      measure: "net",
      filters: { dateRange: { preset: "this_month" } },
      sort: { by: "key", dir: "asc" },
    });
    const v = Object.fromEntries(
      byAccount.series.map((p: any) => [p.label, p.value]),
    );
    expect(v).toEqual({ Main: 250_001 - 12_345, Savings: -99 });
    const savingsOnly = await query({
      groupBy: "none",
      measure: "count",
      filters: {
        accountId: savings.id,
        type: "transfer",
        dateRange: { preset: "this_month" },
      },
    });
    expect(savingsOnly.series[0].value).toBe(2); // in and out
    const pie = await call<any>("validateWidget", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        spec: {
          type: "pie",
          title: "By account",
          query: { source: "transactions", groupBy: "account", measure: "sum" },
        },
      },
    });
    expect(pie.body.valid).toBe(true);
  });
});

describe("M10-API-3 ledger report", () => {
  let u: TestUser;
  let main: any;
  let card: any;

  beforeAll(async () => {
    u = await createUser("ledger");
    [main] = await accountsOf(u);
    await call("updateAccount", {
      user: u,
      params: { budgetId: u.budgetId, accountId: main.id },
      body: { openingBalanceCents: 50_000, openingDate: "2026-10-01" },
    });
    card = await seedAccount(u, u.budgetId, {
      name: "Card",
      kind: "credit",
      openingBalanceCents: -10_000,
      openingDate: "2026-11-10",
    });
    const food = (await seedCategory(u, u.budgetId, "Food")).id;
    const rent = (await seedCategory(u, u.budgetId, "Rent")).id;
    const salary = (await seedCategory(u, u.budgetId, "Salary", "income")).id;
    const r = await createTx(u, [
      tx({
        type: "income",
        name: "Pay",
        amountCents: 300_000,
        categoryId: salary,
        date: "2026-11-01",
      }),
      tx({
        type: "income",
        name: "Gift",
        amountCents: 2_000,
        date: "2026-11-02",
      }),
      tx({
        name: "Rent",
        amountCents: 150_000,
        categoryId: rent,
        date: "2026-11-01",
      }),
      tx({
        name: "Food",
        amountCents: 4_000,
        categoryId: food,
        date: "2026-11-12",
        accountId: card.id,
      }),
      tx({
        name: "Food 2",
        amountCents: 1_500,
        categoryId: food,
        date: "2026-11-13",
      }),
      tx({ name: "Misc", amountCents: 750, date: "2026-11-14" }),
      tx({
        type: "transfer",
        name: "Pay card",
        amountCents: 8_000,
        toAccountId: card.id,
        date: "2026-11-15",
      }),
      // Before the card's opening date: counts toward net, not toward the card's balance.
      tx({
        name: "Old card buy",
        amountCents: 600,
        date: "2026-11-05",
        accountId: card.id,
      }),
      tx({ name: "October", amountCents: 9_999, date: "2026-10-20" }),
      tx({ name: "December", amountCents: 1, date: "2026-12-01" }),
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  it("groups income and expense by category with Uncategorized buckets", async () => {
    const r = await ledger(u);
    expect(r.status).toBe(200);
    expect(r.body.income).toEqual({
      totalCents: 302_000,
      count: 2,
      categories: [
        expect.objectContaining({
          name: "Salary",
          totalCents: 300_000,
          count: 1,
        }),
        expect.objectContaining({
          categoryId: null,
          name: "Uncategorized",
          totalCents: 2_000,
        }),
      ],
    });
    expect(
      r.body.expense.categories.map((c: any) => [
        c.name,
        c.totalCents,
        c.count,
      ]),
    ).toEqual([
      ["Rent", 150_000, 1],
      ["Food", 5_500, 2],
      ["Uncategorized", 1_350, 2],
    ]);
    expect(r.body.expense.totalCents).toBe(156_850);
    expect(r.body.netCents).toBe(302_000 - 156_850);
    expect(r.body.result).toBe("surplus");
    expect(r.body.transfers).toEqual({ count: 1, totalCents: 8_000 });
  });

  it("balances: start, end, in, out; changes plus pre-opening rows add up to net", async () => {
    const r = (await ledger(u)).body;
    const m = r.accounts.find((a: any) => a.id === main.id);
    const c = r.accounts.find((a: any) => a.id === card.id);
    expect(m).toMatchObject({
      isDefault: true,
      startBalanceCents: 50_000 - 9_999,
      changeCents: 300_000 + 2_000 - 150_000 - 1_500 - 750 - 8_000,
      inCents: 302_000,
      outCents: 160_250,
    });
    expect(m.endBalanceCents).toBe(m.startBalanceCents + m.changeCents);
    expect(c).toMatchObject({
      kind: "credit",
      startBalanceCents: -10_000,
      changeCents: -4_000 + 8_000,
      endBalanceCents: -6_000,
    });
    expect(r.beforeOpeningCents).toBe(-600);
    const changes = r.accounts.reduce(
      (s: number, a: any) => s + a.changeCents,
      0,
    );
    expect(changes + r.beforeOpeningCents).toBe(r.netCents);
  });

  it("SQL balances equal the shared in-memory rule on the same rows", async () => {
    const rows = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, u.budgetId));
    const accounts = await db()
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.budgetId, u.budgetId));
    for (const asOf of ["2026-10-31", "2026-11-12", "2026-11-30", undefined]) {
      const api = await call<any>("listAccounts", {
        user: u,
        params: { budgetId: u.budgetId },
        query: asOf ? { asOf } : {},
      });
      for (const a of accounts)
        expect(
          api.body.items.find((x: any) => x.id === a.id).balanceCents,
        ).toBe(accountBalance(a, rows, asOf));
    }
  });

  it("M10-E-2 (API) surplus turns into a deficit after a larger expense", async () => {
    await createTx(u, [
      tx({ name: "Car", amountCents: 200_000, date: "2026-11-20" }),
    ]);
    const r = (await ledger(u)).body;
    expect(r.netCents).toBe(302_000 - 356_850);
    expect(r.result).toBe("deficit");
    const even = await createUser("even");
    expect((await ledger(even)).body).toMatchObject({
      netCents: 0,
      result: "even",
    });
  });

  it("from after to is a 422", async () => {
    expect((await ledger(u, "2026-11-30", "2026-11-01")).status).toBe(422);
  });
});

const csvFile = (text: string) => {
  const fd = new FormData();
  fd.set("file", new File([text], "bank.csv", { type: "text/csv" }));
  // Single amount column, positive is an expense, negatives imported as income.
  fd.set(
    "mapping",
    JSON.stringify({
      version: 1,
      hasHeader: true,
      delimiter: ",",
      columns: { date: "Date", name: "Description", amount: "Amount" },
      dateFormat: "auto",
      amountSign: "positive_is_expense",
      importIncome: true,
    }),
  );
  return fd;
};

describe("M10-API-4 CSV import and bank sync accept into the chosen account", () => {
  it("CSV: chosen account, default when none", async () => {
    const u = await createUser("csv-acct");
    const [main] = await accountsOf(u);
    const savings = await seedAccount(u, u.budgetId, { name: "Savings" });
    const stage = async (text: string, accountId?: string) => {
      const fd = csvFile(text);
      if (accountId) fd.set("accountId", accountId);
      const r = await call<any>("stageCsv", {
        user: u,
        params: { budgetId: u.budgetId },
        formData: fd,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.batchId as string;
    };
    const header = "Description,Date,Amount\n";
    const b1 = await stage(`${header}Coffee,2026-11-05,3.50\n`, savings.id);
    const b2 = await stage(`${header}Lunch,2026-11-06,12.00\n`);
    const staged = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { status: "pending" },
      })
    ).body.items as any[];
    const s1 = staged.find(s => s.batchId === b1);
    const s2 = staged.find(s => s.batchId === b2);
    expect(s1.accountId).toBe(savings.id);
    expect(s2.accountId).toBeNull();
    const acc = await call<any>("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { items: [{ id: s1.id }, { id: s2.id }] },
    });
    expect(acc.status).toBe(200);
    const rows = await db()
      .select({
        name: schema.transactions.name,
        accountId: schema.transactions.accountId,
      })
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, u.budgetId));
    expect(Object.fromEntries(rows.map(r => [r.name, r.accountId]))).toEqual({
      Coffee: savings.id,
      Lunch: main.id,
    });
    // An inactive account takes no import.
    await call("updateAccount", {
      user: u,
      params: { budgetId: u.budgetId, accountId: savings.id },
      body: { isActive: false },
    });
    const fd = csvFile(`${header}Tea,2026-11-07,2.00\n`);
    fd.set("accountId", savings.id);
    expect(
      (
        await call("stageCsv", {
          user: u,
          params: { budgetId: u.budgetId },
          formData: fd,
        })
      ).status,
    ).toBe(422);
  });

  it("bank sync: each bank account gets a ledger account and its rows land there", async () => {
    const bank = container().fakeBank!;
    bank.firstSync = null;
    const u = await createUser("bank-acct");
    const [main] = await accountsOf(u);
    // A ledger account already named like the bank's: the new one gets a distinct name.
    await seedAccount(u, u.budgetId, { name: "Checking" });
    const conn = await call<any>("completeBankLink", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { provider: "plaid", publicToken: "pub-m10" },
    });
    expect(conn.status).toBe(201);
    const ledgerAccounts = await accountsOf(u);
    const byName = Object.fromEntries(ledgerAccounts.map(a => [a.name, a]));
    expect(Object.keys(byName).sort()).toEqual(
      ["Checking", "Checking 1111", "Main", "Savings"].sort(),
    );
    expect(byName.Savings.kind).toBe("savings");
    const banks = conn.body.accounts as any[];
    const checkingBank = banks.find(b => b.name === "Checking");
    const savingsBank = banks.find(b => b.name === "Savings");
    expect(checkingBank.accountId).toBe(byName["Checking 1111"].id);
    expect(savingsBank.accountId).toBe(byName.Savings.id);

    bank.queue.push({
      added: [
        fakeTx({ externalId: "m10-1", name: "Coffee", amountCents: 450 }),
        fakeTx({
          externalId: "m10-2",
          accountExternalId: "acc-2",
          name: "Interest",
          type: "income",
          amountCents: 12,
        }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: "c1",
    });
    const out = await syncConnection(
      container().db.db,
      container().syncDeps!,
      conn.body.id,
    );
    expect(out).toMatchObject({ status: "ok", staged: 2 });
    const staged = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { status: "pending" },
      })
    ).body.items as any[];
    await call("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { items: staged.map(s => ({ id: s.id })) },
    });
    const rows = await db()
      .select({
        name: schema.transactions.name,
        accountId: schema.transactions.accountId,
      })
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, u.budgetId));
    expect(Object.fromEntries(rows.map(r => [r.name, r.accountId]))).toEqual({
      Coffee: byName["Checking 1111"].id,
      Interest: byName.Savings.id,
    });

    // Relinking a bank account sends later rows elsewhere; a bank account without a link uses the default.
    const relink = await call<any>("updateBankConnection", {
      user: u,
      params: { budgetId: u.budgetId, connectionId: conn.body.id },
      body: {
        accounts: [{ id: checkingBank.id, enabled: true, accountId: main.id }],
      },
    });
    expect(relink.status).toBe(200);
    expect(
      relink.body.accounts.find((b: any) => b.id === checkingBank.id).accountId,
    ).toBe(main.id);
    await db()
      .update(schema.bankAccounts)
      .set({ accountId: null })
      .where(eq(schema.bankAccounts.id, savingsBank.id));
    bank.queue.push({
      added: [
        fakeTx({
          externalId: "m10-3",
          name: "Bagel",
          amountCents: 300,
          date: "2026-11-07",
        }),
        fakeTx({
          externalId: "m10-4",
          accountExternalId: "acc-2",
          name: "Bonus",
          type: "income",
          amountCents: 99,
          date: "2026-11-07",
        }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: "c2",
    });
    await syncConnection(
      container().db.db,
      container().syncDeps!,
      conn.body.id,
    );
    const later = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { status: "pending" },
      })
    ).body.items as any[];
    expect(Object.fromEntries(later.map(s => [s.name, s.accountId]))).toEqual({
      Bagel: main.id,
      Bonus: null,
    });
  });
});

describe("review queue: transfer suggestions and income categories", () => {
  it("pairs opposite rows in two accounts; accepting one as a transfer dismisses the other", async () => {
    const u = await createUser("pair");
    const [main] = await accountsOf(u);
    const savings = await seedAccount(u, u.budgetId, { name: "Savings" });
    const header = "Description,Date,Amount\n";
    const stage = async (text: string, accountId?: string) => {
      const fd = csvFile(header + text);
      if (accountId) fd.set("accountId", accountId);
      const r = await call<any>("stageCsv", {
        user: u,
        params: { budgetId: u.budgetId },
        formData: fd,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    };
    await stage(
      "Transfer to savings,2026-11-05,250.00\nCoffee,2026-11-05,4.00\n",
    );
    await stage(
      "Transfer from checking,2026-11-06,-250.00\nUnrelated,2026-11-06,-5.00\n",
      savings.id,
    );
    const q = async () =>
      (
        await call<any>("listStaged", {
          user: u,
          params: { budgetId: u.budgetId },
          query: { status: "pending" },
        })
      ).body.items as any[];
    const items = await q();
    const out = items.find(s => s.name === "Transfer to savings");
    const inn = items.find(s => s.name === "Transfer from checking");
    expect(out).toMatchObject({
      suggestedTransferAccountId: savings.id,
      transferPairId: inn.id,
    });
    expect(inn).toMatchObject({
      suggestedTransferAccountId: main.id,
      transferPairId: out.id,
    });
    // A different amount is not a transfer.
    expect(
      items.find(s => s.name === "Coffee").suggestedTransferAccountId,
    ).toBeNull();

    // Accepting both sides as transfers in one request is refused.
    const both = await call("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        items: [
          { id: out.id, transferAccountId: savings.id },
          { id: inn.id, transferAccountId: main.id },
        ],
      },
    });
    expect(both.status).toBe(422);
    // A transfer has no category.
    const cat = await seedCategory(u, u.budgetId, "Food");
    expect(
      (
        await call("acceptStaged", {
          user: u,
          params: { budgetId: u.budgetId },
          body: {
            items: [
              { id: out.id, transferAccountId: savings.id, categoryId: cat.id },
            ],
          },
        })
      ).status,
    ).toBe(422);

    const before = (await ledger(u)).body;
    const ok = await call<any>("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { items: [{ id: inn.id, transferAccountId: main.id }] },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const [t] = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, ok.body.transactionIds[0]));
    // The income row in savings became money moved from main into savings.
    expect(t).toMatchObject({
      type: "transfer",
      accountId: main.id,
      toAccountId: savings.id,
      amountCents: 25_000,
      categoryId: null,
    });
    const [pair] = await db()
      .select()
      .from(schema.stagedTransactions)
      .where(and(eq(schema.stagedTransactions.id, out.id)));
    expect(pair?.status).toBe("dismissed");
    // Totals did not move; balances did.
    const after = (await ledger(u)).body;
    expect(after.income.totalCents).toBe(before.income.totalCents);
    expect(after.expense.totalCents).toBe(before.expense.totalCents);
    expect(
      after.accounts.find((a: any) => a.id === savings.id).changeCents,
    ).toBe(25_000);

    // The bank re-sending the checking side later is flagged as a duplicate of the transfer.
    await stage("Transfer to savings,2026-11-05,250.00\n");
    const again = (await q()).find(
      s => s.name === "Transfer to savings" && s.id !== out.id,
    );
    expect(again.duplicateConfidence).toBe("likely");
    expect(again.duplicateOf?.id).toBe(t?.id);
    expect(again.suggestedTransferAccountId).toBeNull();
  });

  it("suggests income categories for income rows from past income", async () => {
    const u = await createUser("income-sug");
    const salary = await seedCategory(u, u.budgetId, "Salary", "income");
    await seedCategory(u, u.budgetId, "Payroll stuff");
    await seedTransaction(u, u.budgetId, {
      type: "income",
      name: "ACME PAYROLL",
      categoryId: salary.id,
    });
    const fd = csvFile(
      "Description,Date,Amount\nACME PAYROLL,2026-11-15,-1000.00\n",
    );
    await call("stageCsv", {
      user: u,
      params: { budgetId: u.budgetId },
      formData: fd,
    });
    const [s] = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { status: "pending" },
      })
    ).body.items as any[];
    expect(s).toMatchObject({ type: "income", suggestedCategoryId: salary.id });
    const acc = await call<any>("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { items: [{ id: s.id }] },
    });
    expect(acc.status).toBe(200);
  });
});

describe("agent tools and proposals (M10 scope 9)", () => {
  const run = async (name: string, u: TestUser, input: object) => {
    const tool = AGENT_TOOLS.find(t => t.name === name)!;
    const services = container().services;
    return tool.run(
      {
        actor: u.actor,
        budgetId: u.budgetId,
        origin: "chat",
        conversationId: null,
        services,
        proposals: services.proposals,
        today: TODAY,
      },
      tool.input.parse(input) as never,
    );
  };

  it("list_accounts and ledger_report are read tools over this budget only", async () => {
    const u = await createUser("agent-ledger");
    await createTx(u, [tx({ type: "income", amountCents: 10 })]);
    const accounts = await run("list_accounts", u, {});
    expect(accounts.data).toMatchObject({
      accounts: [expect.objectContaining({ name: "Main", balanceCents: 10 })],
    });
    const report = await run("ledger_report", u, {
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(report.data).toMatchObject({ netCents: 10, result: "surplus" });
    expect(report.summary).toMatch(/surplus/);
    expect(AGENT_TOOLS.find(t => t.name === "list_accounts")?.kind).toBe(
      "read",
    );
    expect(AGENT_TOOLS.find(t => t.name === "ledger_report")?.kind).toBe(
      "read",
    );
    expect(() =>
      AGENT_TOOLS.find(t => t.name === "list_accounts")!.input.parse({
        budgetId: u.budgetId,
      }),
    ).toThrow();
  });

  it("a transfer proposal is a proposal: nothing moves until approval, and it is not income or expense", async () => {
    const u = await createUser("agent-xfer");
    const savings = await seedAccount(u, u.budgetId, { name: "Savings" });
    const before = await snapshot(u.budgetId);
    const p = await call<any>("createProposal", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        summary: "Save 50",
        operations: [
          {
            op: "transaction.create",
            data: tx({
              type: "transfer",
              toAccountId: savings.id,
              amountCents: 5_000,
            }),
          },
          { op: "category.create", data: { name: "Bonus", kind: "income" } },
          {
            op: "transaction.create",
            data: tx({
              type: "income",
              amountCents: 1,
              categoryId: { $ref: 1 },
            }),
          },
        ],
      },
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.preview.totals).toMatchObject({
      incomeDeltaCents: 1,
      expenseDeltaCents: 0,
    });
    expect((await snapshot(u.budgetId)).transactions).toEqual(
      before.transactions,
    );
    const ok = await call("approveProposal", {
      user: u,
      params: { budgetId: u.budgetId, proposalId: p.body.id },
      body: {},
    });
    expect(ok.status).toBe(200);
    const [, s] = await accountsOf(u);
    expect(s).toMatchObject({ name: "Savings", balanceCents: 5_000 });
  });

  it("a proposal with a category of the wrong kind is refused when proposed", async () => {
    const u = await createUser("agent-kind");
    const food = await seedCategory(u, u.budgetId, "Food");
    for (const operations of [
      [
        {
          op: "transaction.create",
          data: tx({ type: "income", categoryId: food.id }),
        },
      ],
      [
        { op: "category.create", data: { name: "Fun" } },
        {
          op: "transaction.create",
          data: tx({ type: "income", categoryId: { $ref: 0 } }),
        },
      ],
    ]) {
      const r = await call("createProposal", {
        user: u,
        params: { budgetId: u.budgetId },
        body: { summary: "Bad", operations },
      });
      expect(r.status).toBe(422);
    }
  });
});

describe("AC-11 refunds lower category spending (issue 21, ADR-0019)", () => {
  /** June: a 1,200 trip (800 hotel, 400 flight), 400 of the flight refunded, and 5,000 of pay. */
  async function trip(label: string) {
    const u = await createUser(label);
    const travel = await seedCategory(u, u.budgetId, "Travel");
    const add = (over: object) =>
      createTx(u, [tx({ date: "2026-06-10", categoryId: travel.id, ...over })]);
    await add({ name: "Hotel", amountCents: 80_000 });
    await add({ name: "Flight", amountCents: 40_000 });
    const pay = await createTx(u, [
      tx({ type: "income", amountCents: 500_000, date: "2026-06-01" }),
    ]);
    expect(pay.status).toBe(201);
    const refund = await add({
      type: "refund",
      name: "Flight refund",
      amountCents: 40_000,
      date: "2026-06-12",
    });
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    return { u, travel, refund: refund.body.items[0] };
  }

  const june = { from: "2026-06-01", to: "2026-06-30" };

  const widget = async (u: TestUser, q: object) => {
    const r = await call<any>("queryWidgets", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        queries: [{ source: "transactions", ...q }],
        today: TODAY,
        dateRange: june,
      },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.results[0];
  };

  const summaryOf = async (u: TestUser, extra: object = {}) =>
    (
      await call<any>("reportSummary", {
        user: u,
        params: { budgetId: u.budgetId },
        query: { ...june, ...extra },
      })
    ).body;

  it("summary, compare, ledger and widgets report the same spending", async () => {
    const { u, travel } = await trip("refund-reports");
    const summary = await summaryOf(u);
    expect(summary.totals).toMatchObject({
      incomeCents: 500_000,
      expenseCents: 80_000,
      netCents: 420_000,
      expenseCount: 2,
      excludedExpenseCount: 0,
    });
    expect(summary.categories).toMatchObject([
      { categoryId: travel.id, totalCents: 80_000, expenseCount: 2 },
    ]);
    const compare = (
      await call<any>("reportCompare", {
        user: u,
        params: { budgetId: u.budgetId },
        query: {
          aFrom: "2026-05-01",
          aTo: "2026-05-31",
          bFrom: june.from,
          bTo: june.to,
        },
      })
    ).body;
    expect(compare.periodB.totals).toMatchObject({
      incomeCents: 500_000,
      incomeCount: 1,
      expenseCents: 80_000,
      expenseCount: 2,
      avgExpenseCents: 40_000,
    });
    expect(compare.periodB.categorySummary).toMatchObject([
      { totalCents: 80_000, count: 2, averageCents: 40_000 },
    ]);
    expect(compare.periodB.topExpenses.map((t: any) => t.name)).toEqual([
      "Hotel",
      "Flight",
    ]);
    const report = (await ledger(u, june.from, june.to)).body;
    expect(report.income).toMatchObject({ totalCents: 500_000, count: 1 });
    expect(report.expense).toMatchObject({
      totalCents: 80_000,
      count: 2,
      categories: [{ categoryId: travel.id, totalCents: 80_000, count: 2 }],
    });
    expect(report.netCents).toBe(420_000);
    const changes = report.accounts.reduce(
      (s: number, a: any) => s + a.changeCents,
      0,
    );
    expect(changes + report.beforeOpeningCents).toBe(report.netCents);

    const expense = { filters: { type: "expense" } };
    const value = async (q: object) => (await widget(u, q)).series[0].value;
    expect(await value({ ...expense, groupBy: "none", measure: "sum" })).toBe(
      80_000,
    );
    expect(await value({ ...expense, groupBy: "none", measure: "count" })).toBe(
      2,
    );
    expect(await value({ ...expense, groupBy: "none", measure: "avg" })).toBe(
      40_000,
    );
    expect(
      await value({ ...expense, groupBy: "category", measure: "sum" }),
    ).toBe(80_000);
    expect(await value({ filters: {}, groupBy: "none", measure: "net" })).toBe(
      420_000,
    );
    const byType = await widget(u, {
      filters: {},
      groupBy: "type",
      measure: "sum",
    });
    expect(byType.series.map((p: any) => [p.key, p.value])).toEqual([
      ["expense", 80_000],
      ["income", 500_000],
    ]);
    const refunds = { filters: { type: "refund" }, groupBy: "none" };
    expect(await value({ ...refunds, measure: "sum" })).toBe(40_000);
    expect(await value({ ...refunds, measure: "count" })).toBe(1);

    await call("setCategoryTarget", {
      user: u,
      params: { budgetId: u.budgetId, categoryId: travel.id },
      body: { amountCents: 75_000 },
    });
    const targets = await call<any>("queryWidgets", {
      user: u,
      params: { budgetId: u.budgetId },
      body: {
        queries: [{ source: "category_targets", filters: { dateRange: june } }],
        today: TODAY,
      },
    });
    expect(targets.body.results[0].series).toMatchObject([
      { key: travel.id, value: 80_000, target: 75_000, remaining: -5_000 },
    ]);
  });

  it("an excluded category excludes its refunds and counts only expenses", async () => {
    const { u, travel } = await trip("refund-excluded");
    const summary = await summaryOf(u, { excludeCategoryIds: travel.id });
    expect(summary.totals).toMatchObject({
      expenseCents: 0,
      expenseCount: 0,
      excludedExpenseCount: 2,
      incomeCents: 500_000,
    });
  });

  it("a month holding only a refund has negative spending", async () => {
    const u = await createUser("refund-only");
    const travel = await seedCategory(u, u.budgetId, "Travel");
    await seedTransaction(u, u.budgetId, {
      type: "refund",
      amountCents: 2_500,
      date: "2026-06-03",
      categoryId: travel.id,
    });
    expect((await summaryOf(u)).totals).toMatchObject({
      incomeCents: 0,
      expenseCents: -2_500,
      netCents: 2_500,
      expenseCount: 0,
    });
    const report = (await ledger(u, june.from, june.to)).body;
    expect(report.expense).toMatchObject({ totalCents: -2_500, count: 0 });
    const avg = await widget(u, {
      filters: { type: "expense" },
      groupBy: "none",
      measure: "avg",
    });
    expect(avg.series[0].value).toBe(0);
  });

  it("type=expense lists expenses and refunds", async () => {
    const { u } = await trip("refund-list");
    const list = async (type: string) =>
      (
        await call<any>("listTransactions", {
          user: u,
          params: { budgetId: u.budgetId },
          query: { type },
        })
      ).body.items.map((i: any) => i.name);
    expect((await list("expense")).sort()).toEqual([
      "Flight",
      "Flight refund",
      "Hotel",
    ]);
    expect(await list("refund")).toEqual(["Flight refund"]);
  });

  it("requires an expense category on create, on becoming a refund and on clearing it", async () => {
    const { u, travel, refund } = await trip("refund-category");
    const pay = await seedCategory(u, u.budgetId, "Pay", "income");
    for (const categoryId of [null, pay.id])
      expect(
        (await createTx(u, [tx({ type: "refund", categoryId })])).status,
      ).toBe(422);
    const update = (id: string, body: object) =>
      call<any>("updateTransaction", {
        user: u,
        params: { budgetId: u.budgetId, transactionId: id },
        body,
      });
    const bare = (await createTx(u, [tx()])).body.items[0];
    expect((await update(bare.id, { type: "refund" })).status).toBe(422);
    expect((await update(refund.id, { categoryId: null })).status).toBe(422);
    const asExpense = await update(refund.id, { type: "expense" });
    expect(asExpense.body).toMatchObject({
      type: "expense",
      categoryId: travel.id,
    });
    const back = await update(refund.id, { type: "refund" });
    expect(back.body).toMatchObject({ type: "refund", categoryId: travel.id });
    // Deleting the category leaves an uncategorised refund that can still be edited.
    await call("deleteCategory", {
      user: u,
      params: { budgetId: u.budgetId, categoryId: travel.id },
    });
    const renamed = await update(refund.id, { name: "Old refund" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body).toMatchObject({ type: "refund", categoryId: null });
    // Saving the form of an uncategorised refund sends its empty category back unchanged.
    expect((await update(refund.id, { categoryId: null })).status).toBe(200);
    expect((await summaryOf(u)).totals.expenseCents).toBe(80_000);
  });

  it("AC-19 a non-member gets 404 and a viewer 403 creating and editing a refund", async () => {
    const { u, travel, refund } = await trip("refund-authz");
    const [viewer, stranger] = await Promise.all([
      createUser("refund-viewer"),
      createUser("refund-stranger"),
    ]);
    await inviteAndAccept(u, u.budgetId, viewer, "viewer");
    const before = await snapshot(u.budgetId);
    for (const [user, status] of [
      [viewer, 403],
      [stranger, 404],
    ] as const) {
      const made = await call("createTransactions", {
        user,
        params: { budgetId: u.budgetId },
        body: { items: [tx({ type: "refund", categoryId: travel.id })] },
      });
      expect(made.status).toBe(status);
      const edited = await call("updateTransaction", {
        user,
        params: { budgetId: u.budgetId, transactionId: refund.id },
        body: { amountCents: 1 },
      });
      expect(edited.status).toBe(status);
    }
    expect(await snapshot(u.budgetId)).toEqual(before);
  });

  it("an imported money-in bank row matches an existing refund as a likely duplicate", async () => {
    const { u } = await trip("refund-dupe");
    const fd = new FormData();
    fd.set(
      "file",
      new File(
        ["Date,Name,Amt\n2026-06-13,Flight refund,-400.00\n"],
        "bank.csv",
        { type: "text/csv" },
      ),
    );
    fd.set(
      "mapping",
      JSON.stringify({ ...PRESET_MAPPING, importIncome: true }),
    );
    const r = await call<any>("stageCsv", {
      user: u,
      params: { budgetId: u.budgetId },
      formData: fd,
    });
    expect(r.body, JSON.stringify(r.body)).toMatchObject({
      staged: 1,
      duplicates: 1,
    });
  });

  it("proposals carry refunds: kind checked, spending delta negative, search tool accepts the type", async () => {
    const { u, travel } = await trip("refund-proposal");
    const pay = await seedCategory(u, u.budgetId, "Pay", "income");
    const propose = (data: object) =>
      call<any>("createProposal", {
        user: u,
        params: { budgetId: u.budgetId },
        body: {
          summary: "Refund",
          operations: [{ op: "transaction.create", data: tx(data) }],
        },
      });
    for (const categoryId of [pay.id, null])
      expect((await propose({ type: "refund", categoryId })).status).toBe(422);
    const ok = await propose({
      type: "refund",
      categoryId: travel.id,
      amountCents: 700,
    });
    expect(ok.body.preview.totals).toMatchObject({
      expenseDeltaCents: -700,
      incomeDeltaCents: 0,
    });
    const tool = AGENT_TOOLS.find(t => t.name === "query_transactions")!;
    expect(() => tool.input.parse({ type: "refund" })).not.toThrow();
  });
});
