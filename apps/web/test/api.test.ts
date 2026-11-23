/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@kash/db";
import {
  MAX_AMOUNT_CENTS,
  buildOpenApiDocument,
  endpoints,
} from "@kash/contract";
import {
  addMember,
  call,
  container,
  createBudgetFor,
  createUser,
  db,
  seedCategory,
  seedTransaction,
  type TestUser,
} from "./helpers";

interface Tx {
  id: string;
  name: string;
  date: string;
  amountCents: number;
  categoryId: string | null;
  type: string;
}
interface Page {
  items: Tx[];
  nextCursor: string | null;
}

const item = (over: Record<string, unknown> = {}) => ({
  type: "expense",
  name: "Coffee",
  amountCents: 350,
  date: "2026-11-05",
  ...over,
});

describe("M1-API-1 signup", () => {
  it("creates a user, a budget named My Budget and an owner membership", async () => {
    const u = await createUser("signup");
    const rows = await db()
      .select()
      .from(schema.budgetMembers)
      .where(eq(schema.budgetMembers.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("owner");
    const me = await call<{
      user: { email: string };
      budgets: { name: string; role: string }[];
    }>("me", { user: u });
    expect(me.body.user.email).toBe(u.email);
    expect(me.body.budgets).toMatchObject([
      { name: "My Budget", role: "owner", currency: "USD" },
    ]);
  });

  it("me heals a user who has no budget", async () => {
    const u = await createUser("heal");
    await db().delete(schema.budgets).where(eq(schema.budgets.id, u.budgetId));
    const me = await call<{ budgets: unknown[] }>("me", { user: u });
    expect(me.body.budgets).toHaveLength(1);
  });
});

describe("transactions", () => {
  let u: TestUser;
  let budgetId: string;
  beforeAll(async () => {
    u = await createUser("tx");
    budgetId = u.budgetId;
  });

  it("M1-API-2 creates one, and 500 in bulk", async () => {
    const one = await call<{ items: Tx[] }>("createTransactions", {
      user: u,
      params: { budgetId },
      body: { items: [item()] },
    });
    expect(one.status).toBe(201);
    expect(one.body.items[0]).toMatchObject({
      name: "Coffee",
      amountCents: 350,
      date: "2026-11-05",
      categoryId: null,
    });
    const many = await call<{ items: Tx[] }>("createTransactions", {
      user: u,
      params: { budgetId },
      body: {
        items: Array.from({ length: 500 }, (_, i) =>
          item({ name: `Bulk ${i}` }),
        ),
      },
    });
    expect(many.status).toBe(201);
    expect(many.body.items).toHaveLength(500);
    const over = await call("createTransactions", {
      user: u,
      params: { budgetId },
      body: { items: Array.from({ length: 501 }, () => item()) },
    });
    expect(over.status).toBe(422);
  });

  it("M1-API-2 a bulk request with one invalid item writes none and reports the index", async () => {
    const before = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, budgetId));
    const r = await call<{
      error: { details: { path: (string | number)[] }[] };
    }>("createTransactions", {
      user: u,
      params: { budgetId },
      body: { items: [item(), item(), item({ amountCents: 0 }), item()] },
    });
    expect(r.status).toBe(422);
    expect(
      r.body.error.details.some(d => d.path[0] === "items" && d.path[1] === 2),
    ).toBe(true);
    const after = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, budgetId));
    expect(after).toHaveLength(before.length);
  });

  it.each([0, -5, 1.5, MAX_AMOUNT_CENTS + 1, "12.50", null])(
    "M1-API-4 amountCents %j -> 422",
    async amountCents => {
      const r = await call("createTransactions", {
        user: u,
        params: { budgetId },
        body: { items: [item({ amountCents })] },
      });
      expect(r.status).toBe(422);
    },
  );

  it("M1-API-4 accepts the maximum", async () => {
    const r = await call("createTransactions", {
      user: u,
      params: { budgetId },
      body: { items: [item({ amountCents: MAX_AMOUNT_CENTS })] },
    });
    expect(r.status).toBe(201);
  });

  it("rejects impossible dates and a non-JSON body", async () => {
    for (const date of ["2026-02-30", "11/05/2026", "2026-13-01"]) {
      expect(
        (
          await call("createTransactions", {
            user: u,
            params: { budgetId },
            body: { items: [item({ date })] },
          })
        ).status,
      ).toBe(422);
    }
    const r = await call("createTransactions", {
      user: u,
      params: { budgetId },
      headers: { "content-type": "application/json" },
    });
    expect(r.status).toBe(422);
  });

  describe("update, delete, filters, pagination", () => {
    let w: TestUser;
    let wb: string;
    let food: string;
    beforeAll(async () => {
      w = await createUser("txf");
      wb = w.budgetId;
      food = (await seedCategory(w, wb, "Food")).id;
      await seedTransaction(w, wb, {
        name: "Lunch Deli",
        date: "2026-11-01",
        categoryId: food,
        amountCents: 1200,
      });
      await seedTransaction(w, wb, {
        name: "Dinner",
        date: "2026-11-02",
        categoryId: food,
        amountCents: 3000,
      });
      await seedTransaction(w, wb, {
        name: "Bus",
        date: "2026-11-03",
        amountCents: 250,
      });
      await seedTransaction(w, wb, {
        type: "income",
        name: "Pay",
        date: "2026-11-03",
        amountCents: 100000,
      });
      await seedTransaction(w, wb, {
        name: "Late",
        date: "2026-11-30",
        amountCents: 100,
      });
    });

    it("M1-API-3 filters by type, inclusive date range, category, uncategorised and name", async () => {
      const list = async (query: Record<string, string>) =>
        (
          await call<Page>("listTransactions", {
            user: w,
            params: { budgetId: wb },
            query,
          })
        ).body.items.map(i => i.name);
      expect(await list({ type: "income" })).toEqual(["Pay"]);
      expect(await list({ from: "2026-11-02", to: "2026-11-03" })).toEqual(
        expect.arrayContaining(["Dinner", "Bus", "Pay"]),
      );
      expect(await list({ from: "2026-11-02", to: "2026-11-03" })).toHaveLength(
        3,
      );
      expect(await list({ from: "2026-11-30", to: "2026-11-30" })).toEqual([
        "Late",
      ]);
      expect(await list({ categoryId: food })).toEqual([
        "Dinner",
        "Lunch Deli",
      ]);
      expect((await list({ categoryId: "none" })).sort()).toEqual([
        "Bus",
        "Late",
        "Pay",
      ]);
      expect(await list({ q: "deli" })).toEqual(["Lunch Deli"]);
      expect(await list({ q: "%" })).toEqual([]);
    });

    it("M1-API-3 sorts by date descending", async () => {
      const r = await call<Page>("listTransactions", {
        user: w,
        params: { budgetId: wb },
      });
      const dates = r.body.items.map(i => i.date);
      expect(dates).toEqual([...dates].sort().reverse());
    });

    it("M1-API-3 pagination returns every row exactly once", async () => {
      const bulk = await createUser("page");
      await call("createTransactions", {
        user: bulk,
        params: { budgetId: bulk.budgetId },
        body: {
          items: Array.from({ length: 120 }, (_, i) =>
            item({
              name: `Row ${i}`,
              date: `2026-11-${String((i % 5) + 1).padStart(2, "0")}`,
            }),
          ),
        },
      });
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const r: { body: Page } = await call<Page>("listTransactions", {
          user: bulk,
          params: { budgetId: bulk.budgetId },
          query: { limit: 25, cursor },
        });
        seen.push(...r.body.items.map(i => i.id));
        cursor = r.body.nextCursor ?? undefined;
        pages++;
      } while (cursor && pages < 20);
      expect(pages).toBe(5);
      expect(seen).toHaveLength(120);
      expect(new Set(seen).size).toBe(120);
    });

    it("rejects a garbage cursor", async () => {
      expect(
        (
          await call("listTransactions", {
            user: w,
            params: { budgetId: wb },
            query: { cursor: "nope" },
          })
        ).status,
      ).toBe(422);
    });

    it("M1-API-3 updates each field, then deletes", async () => {
      const created = await seedTransaction(w, wb, {
        name: "Edit me",
        date: "2026-10-10",
        amountCents: 500,
      });
      const params = { budgetId: wb, transactionId: created.id };
      const patch = async (body: Record<string, unknown>) =>
        (await call<Tx>("updateTransaction", { user: w, params, body })).body;
      expect(await patch({ name: "Renamed" })).toMatchObject({
        name: "Renamed",
        amountCents: 500,
      });
      expect(await patch({ amountCents: 777 })).toMatchObject({
        amountCents: 777,
      });
      expect(await patch({ date: "2026-10-11" })).toMatchObject({
        date: "2026-10-11",
      });
      expect(await patch({ categoryId: food })).toMatchObject({
        categoryId: food,
      });
      // M10: a new type clears a category of the other kind.
      expect(await patch({ type: "income" })).toMatchObject({
        type: "income",
        categoryId: null,
      });
      expect(await patch({ type: "expense", categoryId: food })).toMatchObject({
        type: "expense",
        categoryId: food,
      });
      expect(await patch({ categoryId: null })).toMatchObject({
        categoryId: null,
      });
      expect(await patch({ notes: "hello" })).toMatchObject({
        name: "Renamed",
      });
      expect(
        (await call("updateTransaction", { user: w, params, body: {} })).status,
      ).toBe(422);
      expect(
        (
          await call("updateTransaction", {
            user: w,
            params,
            body: { amountCents: -1 },
          })
        ).status,
      ).toBe(422);
      expect(
        (await call("deleteTransaction", { user: w, params })).status,
      ).toBe(204);
      expect((await call("getTransaction", { user: w, params })).status).toBe(
        404,
      );
    });
  });
});

describe("categories", () => {
  it("M1-API-5 duplicate names (case-insensitive) conflict; delete uncategorises; deactivate keeps transactions", async () => {
    const u = await createUser("cat");
    const params = { budgetId: u.budgetId };
    const c = await call<{ id: string }>("createCategory", {
      user: u,
      params,
      body: { name: "Fuel", kind: "expense" },
    });
    expect(c.status).toBe(201);
    expect(
      (
        await call("createCategory", {
          user: u,
          params,
          body: { name: "fUEL", kind: "expense" },
        })
      ).status,
    ).toBe(409);
    const other = await call<{ id: string }>("createCategory", {
      user: u,
      params,
      body: { name: "Other", kind: "expense" },
    });
    expect(
      (
        await call("updateCategory", {
          user: u,
          params: { ...params, categoryId: other.body.id },
          body: { name: "FUEL" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("createCategory", {
          user: u,
          params,
          body: { name: "x", kind: "expense" },
        })
      ).status,
    ).toBe(422);

    const tx = await seedTransaction(u, u.budgetId, { categoryId: c.body.id });
    const list = await call<{
      items: { id: string; transactionCount: number; isActive: boolean }[];
    }>("listCategories", { user: u, params });
    expect(
      list.body.items.find(i => i.id === c.body.id)?.transactionCount,
    ).toBe(1);

    const off = await call<{ isActive: boolean }>("updateCategory", {
      user: u,
      params: { ...params, categoryId: c.body.id },
      body: { isActive: false },
    });
    expect(off.body.isActive).toBe(false);
    expect(
      (
        await call<{ items: unknown[] }>("listCategories", {
          user: u,
          params,
          query: { active: "true" },
        })
      ).body.items,
    ).toHaveLength(1);
    expect(
      (
        await call<{ items: unknown[] }>("listCategories", {
          user: u,
          params,
          query: { active: "false" },
        })
      ).body.items,
    ).toHaveLength(1);
    const kept = await call<Tx>("getTransaction", {
      user: u,
      params: { ...params, transactionId: tx.id },
    });
    expect(kept.body.categoryId).toBe(c.body.id);

    expect(
      (
        await call("deleteCategory", {
          user: u,
          params: { ...params, categoryId: c.body.id },
        })
      ).status,
    ).toBe(204);
    const after = await call<Tx>("getTransaction", {
      user: u,
      params: { ...params, transactionId: tx.id },
    });
    expect(after.body.categoryId).toBeNull();
  });
});

describe("budgets", () => {
  it("M1-API-6 deleting the only budget conflicts; deleting another removes all its rows", async () => {
    const u = await createUser("bud");
    expect(
      (
        await call("deleteBudget", {
          user: u,
          params: { budgetId: u.budgetId },
        })
      ).status,
    ).toBe(409);

    const extra = await createBudgetFor(u, "Second");
    const cat = await seedCategory(u, extra.id, "Gone");
    await seedTransaction(u, extra.id, { categoryId: cat.id });
    await db()
      .insert(schema.importPresets)
      .values({ budgetId: extra.id, name: "p", mapping: {} });
    expect(
      (await call("deleteBudget", { user: u, params: { budgetId: extra.id } }))
        .status,
    ).toBe(204);
    for (const table of [
      schema.budgetMembers,
      schema.categories,
      schema.transactions,
      schema.importPresets,
    ]) {
      expect(
        await db().select().from(table).where(eq(table.budgetId, extra.id)),
      ).toHaveLength(0);
    }
    expect(
      (await call("getBudget", { user: u, params: { budgetId: extra.id } }))
        .status,
    ).toBe(404);
  });

  it("creates, renames and validates", async () => {
    const u = await createUser("bud2");
    const b = await call<{ id: string; currency: string; role: string }>(
      "createBudget",
      { user: u, body: { name: "Holiday", currency: "EUR" } },
    );
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ currency: "EUR", role: "owner" });
    expect(
      (await call("createBudget", { user: u, body: { name: "x" } })).status,
    ).toBe(422);
    expect(
      (
        await call("createBudget", {
          user: u,
          body: { name: "Fine", currency: "usd" },
        })
      ).status,
    ).toBe(422);
    const r = await call<{ name: string }>("updateBudget", {
      user: u,
      params: { budgetId: b.body.id },
      body: { name: "Holiday 2" },
    });
    expect(r.body.name).toBe("Holiday 2");
    expect(
      (
        await call("updateBudget", {
          user: u,
          params: { budgetId: b.body.id },
          body: {},
        })
      ).status,
    ).toBe(422);
  });

  it("an editor member sees the budget with their own role", async () => {
    const owner = await createUser("o");
    const ed = await createUser("e");
    await addMember(owner.budgetId, ed.id, "editor");
    const r = await call<{ role: string }>("getBudget", {
      user: ed,
      params: { budgetId: owner.budgetId },
    });
    expect(r.body.role).toBe("editor");
  });
});

describe("reports", () => {
  let u: TestUser;
  let g: string;
  beforeAll(async () => {
    u = await createUser("rep");
    g = (await seedCategory(u, u.budgetId, "Groceries")).id;
    const r = (await seedCategory(u, u.budgetId, "Rent")).id;
    await seedTransaction(u, u.budgetId, {
      type: "income",
      name: "Pay",
      amountCents: 500_000,
      date: "2026-11-01",
    });
    await seedTransaction(u, u.budgetId, {
      name: "Rent",
      amountCents: 120_000,
      date: "2026-11-01",
      categoryId: r,
    });
    await seedTransaction(u, u.budgetId, {
      name: "Shop",
      amountCents: 4_321,
      date: "2026-11-02",
      categoryId: g,
    });
    await seedTransaction(u, u.budgetId, {
      name: "Misc",
      amountCents: 999,
      date: "2026-11-04",
    });
    await seedTransaction(u, u.budgetId, {
      name: "Oct shop",
      amountCents: 2_000,
      date: "2026-10-15",
      categoryId: g,
    });
    await seedTransaction(u, u.budgetId, {
      name: "Outside",
      amountCents: 9_999,
      date: "2026-12-01",
    });
  });

  it("M1-API-7 summary matches hand-computed totals, exclusions and a one-day range", async () => {
    const params = { budgetId: u.budgetId };
    const s = await call<any>("reportSummary", {
      user: u,
      params,
      query: { from: "2026-11-01", to: "2026-11-10" },
    });
    expect(s.body.totals).toEqual({
      incomeCents: 500_000,
      expenseCents: 125_320,
      netCents: 374_680,
      result: "surplus",
      expenseCount: 3,
      excludedExpenseCount: 0,
      avgExpensePerDayCents: 12_532,
    });
    expect(s.body.categories.map((c: { name: string }) => c.name)).toEqual([
      "Rent",
      "Groceries",
      "Uncategorized",
    ]);

    const ex = await call<any>("reportSummary", {
      user: u,
      params,
      query: { from: "2026-11-01", to: "2026-11-10", excludeCategoryIds: g },
    });
    expect(ex.body.totals).toMatchObject({
      expenseCents: 120_999,
      expenseCount: 2,
      excludedExpenseCount: 1,
    });
    expect(
      ex.body.categories.find((c: { name: string }) => c.name === "Groceries")
        .excluded,
    ).toBe(true);

    const one = await call<any>("reportSummary", {
      user: u,
      params,
      query: { from: "2026-11-02", to: "2026-11-02" },
    });
    expect(one.body.range.days).toBe(1);
    expect(one.body.totals.avgExpensePerDayCents).toBe(4_321);

    expect(
      (
        await call("reportSummary", {
          user: u,
          params,
          query: { from: "2026-11-10", to: "2026-11-01" },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("reportSummary", {
          user: u,
          params,
          query: { from: "2026-11-01" },
        })
      ).status,
    ).toBe(422);
  });

  it("M1-API-8 compare matches a fixture", async () => {
    const c = await call<any>("reportCompare", {
      user: u,
      params: { budgetId: u.budgetId },
      query: {
        aFrom: "2026-10-01",
        aTo: "2026-10-31",
        bFrom: "2026-11-01",
        bTo: "2026-11-30",
      },
    });
    expect(c.body.periodA.totals).toMatchObject({
      expenseCents: 2_000,
      incomeCents: 0,
      days: 31,
    });
    expect(c.body.periodB.totals).toMatchObject({
      expenseCents: 125_320,
      incomeCents: 500_000,
      expenseCount: 3,
      incomeCount: 1,
    });
    expect(c.body.comparison.totalsDelta).toMatchObject({
      expenseCents: 123_320,
      incomeCents: 500_000,
    });
    expect(c.body.comparison.totalsDelta.expensePct).toBeCloseTo(61.66);
    const byName = Object.fromEntries(
      c.body.comparison.categories.map((x: { name: string }) => [x.name, x]),
    );
    expect(byName.Groceries.delta).toEqual({
      totalCents: 2_321,
      totalPct: 1.1605,
    });
    expect(byName.Rent.periodA).toBeNull();
    expect(byName.Rent.delta.totalPct).toBeNull();
    expect(byName.Uncategorized.periodB.totalCents).toBe(999);
    expect(c.body.comparison.categories[0].name).toBe("Rent");
    expect(
      c.body.periodB.topExpenses.map(
        (e: { amountCents: number }) => e.amountCents,
      ),
    ).toEqual([120_000, 4_321, 999]);
  });
});

describe("M1-API-9 CSV preview", () => {
  const upload = (csv: string, size?: number) => {
    const fd = new FormData();
    fd.set("file", new File([csv], "x.csv", { type: "text/csv" }));
    void size;
    return fd;
  };
  let u: TestUser;
  beforeAll(async () => {
    u = await createUser("csv");
    const food = await seedCategory(u, u.budgetId, "Groceries");
    await seedTransaction(u, u.budgetId, {
      name: "Trader Joes",
      categoryId: food.id,
    });
  });

  it.each([
    [
      "debit-credit",
      "Description,Transaction Date,Debit,Credit\nTRADER JOES #1,11/05/2026,12.34,\nPaycheck,11/06/2026,,900.00\n",
      1,
      1,
    ],
    [
      "single-amount",
      "Description,Date,Amount\nTrader Joes,2026-11-05,12.34\nRefund,2026-11-06,-5.00\n",
      1,
      1,
    ],
    [
      "withdrawals-deposits",
      "Description,Date,Withdrawals,Deposits\nTrader Joes,11/05/2026,12.34,\nInterest,11/06/2026,,0.45\n",
      1,
      1,
    ],
  ])("%s", async (preset, csv, candidates, issues) => {
    const r = await call<any>("importCsvPreview", {
      user: u,
      params: { budgetId: u.budgetId },
      formData: upload(csv),
    });
    expect(r.status).toBe(200);
    expect(r.body.preset).toBe(preset);
    expect(r.body.candidates).toHaveLength(candidates);
    expect(r.body.issues).toHaveLength(issues);
    expect(r.body.candidates[0]).toMatchObject({
      amountCents: 1234,
      date: "2026-11-05",
    });
    expect(r.body.candidates[0].suggestedCategoryId).not.toBeNull();
    const rows = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, u.budgetId));
    expect(rows).toHaveLength(1); // the preview wrote nothing
  });

  it("unknown columns -> 422; no usable rows -> 422; missing file -> 422", async () => {
    const params = { budgetId: u.budgetId };
    expect(
      (
        await call("importCsvPreview", {
          user: u,
          params,
          formData: upload("Payee,When\nx,y\n"),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("importCsvPreview", {
          user: u,
          params,
          formData: upload("Description,Date,Amount\nx,nope,1\n"),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("importCsvPreview", {
          user: u,
          params,
          formData: new FormData(),
        })
      ).status,
    ).toBe(422);
  });

  it("a file over 5 MB -> 413", async () => {
    const big = `Description,Date,Amount\n${"Coffee,2026-11-05,1.00\n".repeat(260_000)}`;
    expect(big.length).toBeGreaterThan(5 * 1024 * 1024);
    const r = await call("importCsvPreview", {
      user: u,
      params: { budgetId: u.budgetId },
      formData: upload(big),
    });
    expect(r.status).toBe(413);
  });
});

describe("M1-API-10 OpenAPI", () => {
  it("lists every endpoint with an operationId and an authz description", () => {
    const doc = buildOpenApiDocument() as {
      openapi: string;
      paths: Record<
        string,
        Record<
          string,
          {
            operationId: string;
            description: string;
            responses: Record<string, unknown>;
          }
        >
      >;
    };
    expect(doc.openapi).toBe("3.1.0");
    const ops = Object.values(doc.paths).flatMap(p => Object.values(p));
    expect(ops.map(o => o.operationId).sort()).toEqual(
      endpoints.map(e => e.id).sort(),
    );
    for (const op of ops) {
      expect(op.description).toMatch(/^Authz: /);
      expect(Object.keys(op.responses).length).toBeGreaterThan(0);
    }
  });

  it("GET /api/v1/openapi.json is public and serves the document", async () => {
    const { GET } = await import("@/app/api/v1/openapi.json/route");
    const res = GET();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { openapi: string }).openapi).toBe("3.1.0");
  });
});

describe("request hygiene", () => {
  it("refuses a state-changing request from another origin", async () => {
    const u = await createUser("csrf");
    const r = await call("createCategory", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "Evil", kind: "expense" },
      headers: { origin: "https://evil.example" },
    });
    expect(r.status).toBe(403);
    const ok = await call("createCategory", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "Fine", kind: "expense" },
      headers: { origin: "http://localhost:3000" },
    });
    expect(ok.status).toBe(201);
    expect(container().appUrl).toBe("http://localhost:3000");
  });
});

describe("instance config (M2)", () => {
  it("GET /api/v1/config is public and reports the mode", async () => {
    const r = await call<{
      signupMode: string;
      emailConfigured: boolean;
      signupAllowed: boolean;
      version: string;
    }>("instanceConfig");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      signupMode: "open",
      emailConfigured: false,
      signupAllowed: true,
    });
  });

  it("GET /api/v1/health reports db ok and the version, and nothing else", async () => {
    const r = await call<Record<string, unknown>>("health");
    expect(Object.keys(r.body).sort()).toEqual(["db", "status", "version"]);
  });
});
