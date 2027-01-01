/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, and } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { schema } from "@kash/db";
import { dashboardTemplates } from "@kash/contract";
import { mergeTail } from "@kash/contract";
import {
  call,
  createUser,
  db,
  inviteAndAccept,
  seedCategory,
  seedTransaction,
  type TestUser,
} from "./helpers";

const TODAY = "2026-11-14";

/** Run one query; unwrap the single slot. */
async function run(
  user: TestUser,
  budgetId: string,
  query: object,
  extra: object = {},
) {
  const r = await call<any>("queryWidgets", {
    user,
    params: { budgetId },
    body: {
      queries: [{ source: "transactions", ...query }],
      today: TODAY,
      ...extra,
    },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.results[0];
}
const values = (res: any) =>
  Object.fromEntries(res.series.map((p: any) => [p.label, p.value]));

interface World {
  owner: TestUser;
  viewer: TestUser;
  budgetId: string;
  g: string;
  d: string;
  travel: string;
}
let w: World;
let other: { user: TestUser; budgetId: string; catId: string };

beforeAll(async () => {
  const owner = await createUser("owner");
  const viewer = await createUser("viewer");
  const budgetId = owner.budgetId;
  await inviteAndAccept(owner, budgetId, viewer, "viewer");
  const g = (await seedCategory(owner, budgetId, "Groceries")).id;
  const d = (await seedCategory(owner, budgetId, "Dining")).id;
  const travel = (await seedCategory(owner, budgetId, "Travel")).id;
  const tx = (
    name: string,
    amountCents: number,
    date: string,
    categoryId: string | null,
    type: "expense" | "income" = "expense",
  ) =>
    seedTransaction(owner, budgetId, {
      name,
      amountCents,
      date,
      categoryId,
      type,
    });
  await tx("Trader Joes", 1000, "2026-11-02", g);
  await tx("Whole Foods", 2500, "2026-11-02", g);
  await tx("Taqueria", 1500, "2026-11-10", d);
  await tx("50% off sale", 700, "2026-11-10", null);
  await tx("Under_score", 300, "2026-11-14", d);
  await tx("Salary", 400000, "2026-11-01", null, "income");
  await tx("Old groceries", 2000, "2026-10-20", g);
  await tx("Old dinner", 5000, "2026-10-05", d);
  w = { owner, viewer, budgetId, g, d, travel };

  const stranger = await createUser("other");
  const cat = (await seedCategory(stranger, stranger.budgetId, "Other cat")).id;
  await seedTransaction(stranger, stranger.budgetId, {
    name: "Theirs",
    amountCents: 123,
    date: "2026-11-05",
    categoryId: cat,
  });
  other = { user: stranger, budgetId: stranger.budgetId, catId: cat };
});

describe("M6-U-3 compiler and executor against a fixture database", () => {
  const expense = { type: "expense" };
  it("measures with groupBy none", async () => {
    const f = { filters: expense, groupBy: "none" };
    expect(
      (await run(w.owner, w.budgetId, { ...f, measure: "sum" })).series[0]
        .value,
    ).toBe(6000);
    expect(
      (await run(w.owner, w.budgetId, { ...f, measure: "count" })).series[0]
        .value,
    ).toBe(5);
    expect(
      (await run(w.owner, w.budgetId, { ...f, measure: "avg" })).series[0]
        .value,
    ).toBe(1200);
    const net = await run(w.owner, w.budgetId, {
      groupBy: "none",
      measure: "net",
    });
    expect(net.series[0].value).toBe(394000);
    expect(net.unit).toBe("cents");
    expect(
      (await run(w.owner, w.budgetId, { ...f, measure: "count" })).unit,
    ).toBe("count");
    expect(
      (await run(w.owner, w.budgetId, { ...f, measure: "sum" })).range,
    ).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("groupBy category and type", async () => {
    const byCat = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "category",
      measure: "sum",
      sort: { by: "value", dir: "desc" },
    });
    expect(byCat.series.map((p: any) => [p.label, p.value])).toEqual([
      ["Groceries", 3500],
      ["Dining", 1800],
      ["Uncategorized", 700],
    ]);
    const counts = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "category",
      measure: "count",
    });
    expect(values(counts)).toEqual({
      Groceries: 2,
      Dining: 2,
      Uncategorized: 1,
    });
    const avg = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "category",
      measure: "avg",
    });
    expect(values(avg)).toEqual({
      Groceries: 1750,
      Dining: 900,
      Uncategorized: 700,
    });
    const byType = await run(w.owner, w.budgetId, {
      groupBy: "type",
      measure: "sum",
    });
    expect(values(byType)).toEqual({ Expense: 6000, Income: 400000 });
    const net = await run(w.owner, w.budgetId, {
      groupBy: "category",
      measure: "net",
    });
    expect(values(net)).toEqual({
      Groceries: -3500,
      Dining: -1800,
      Uncategorized: 400000 - 700,
    });
  });

  it("time buckets are zero-filled", async () => {
    const day = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "day",
      measure: "sum",
    });
    expect(day.series).toHaveLength(30);
    expect(day.series[0]).toMatchObject({ key: "2026-11-01", value: 0 });
    expect(
      Object.fromEntries(
        day.series
          .filter((p: any) => p.value)
          .map((p: any) => [p.key, p.value]),
      ),
    ).toEqual({
      "2026-11-02": 3500,
      "2026-11-10": 2200,
      "2026-11-14": 300,
    });
    const week = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "week",
      measure: "sum",
    });
    expect(week.series.map((p: any) => [p.key, p.value])).toEqual([
      ["2026-10-26", 0], // 1 Nov is a Sunday: only the income falls here
      ["2026-11-02", 3500],
      ["2026-11-09", 2500],
      ["2026-11-16", 0],
      ["2026-11-23", 0],
      ["2026-11-30", 0],
    ]);
    const month = await run(w.owner, w.budgetId, {
      filters: { ...expense, dateRange: { preset: "this_year" } },
      groupBy: "month",
      measure: "sum",
    });
    expect(month.series).toHaveLength(12);
    expect(values(month)).toMatchObject({
      "2026-10": 7000,
      "2026-11": 6000,
      "2026-01": 0,
      "2026-12": 0,
    });
    const year = await run(w.owner, w.budgetId, {
      filters: { ...expense, dateRange: { preset: "all_time" } },
      groupBy: "year",
      measure: "sum",
    });
    expect(year.series).toEqual([{ key: "2026", label: "2026", value: 13000 }]);
  });

  it("compare uses the immediately preceding range of equal length", async () => {
    const res = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "category",
      measure: "sum",
      compare: "previous_period",
      sort: { by: "value", dir: "desc" },
    });
    expect(res.compareRange).toEqual({ from: "2026-10-02", to: "2026-10-31" });
    expect(values({ series: res.compare })).toEqual({
      Groceries: 2000,
      Dining: 5000,
    });
    const none = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "none",
      measure: "sum",
      compare: "previous_period",
    });
    expect(none.compare[0].value).toBe(7000);
    const year = await run(w.owner, w.budgetId, {
      filters: expense,
      groupBy: "none",
      measure: "sum",
      compare: "previous_year",
    });
    expect(year.compareRange).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(year.compare[0].value).toBe(0);
  });

  it("maxItems merges the tail into Other", () => {
    const series = [
      { key: "a", label: "A", value: 10 },
      { key: "b", label: "B", value: 30 },
      { key: "c", label: "C", value: 20 },
      { key: "d", label: "D", value: 5 },
    ];
    expect(mergeTail(series, 3).map(p => [p.label, p.value])).toEqual([
      ["B", 30],
      ["C", 20],
      ["Other", 15],
    ]);
    expect(mergeTail(series, 10)).toBe(series);
    expect(mergeTail(series, undefined)).toBe(series);
  });

  it("filters: categories, exclusions, amounts and literal nameContains", async () => {
    const q = (filters: object) =>
      run(w.owner, w.budgetId, {
        filters: { type: "expense", ...filters },
        groupBy: "none",
        measure: "sum",
      });
    expect((await q({ categoryIds: [w.g] })).series[0].value).toBe(3500);
    expect((await q({ categoryIds: [null] })).series[0].value).toBe(700);
    expect((await q({ categoryIds: [w.d, null] })).series[0].value).toBe(2500);
    expect((await q({ excludeCategoryIds: [w.g] })).series[0].value).toBe(2500);
    expect(
      (await q({ amountCents: { min: 1000, max: 1500 } })).series[0].value,
    ).toBe(2500);
    expect((await q({ nameContains: "TRADER" })).series[0].value).toBe(1000); // case-insensitive
    // `%` and `_` are literal, not wildcards.
    expect((await q({ nameContains: "%" })).series[0].value).toBe(700);
    expect((await q({ nameContains: "_" })).series[0].value).toBe(300);
    expect((await q({ nameContains: "50% off" })).series[0].value).toBe(700);
    expect((await q({ nameContains: "\\" })).series[0].value).toBe(0);
  });

  it("M6-U-4 rows honour sort and limit", async () => {
    const byAmount = await run(w.owner, w.budgetId, {
      filters: { type: "expense" },
      groupBy: "none",
      measure: "rows",
      sort: { by: "amount", dir: "desc" },
      limit: 2,
    });
    expect(
      byAmount.rows.map((r: any) => [r.name, r.amountCents, r.category]),
    ).toEqual([
      ["Whole Foods", 2500, "Groceries"],
      ["Taqueria", 1500, "Dining"],
    ]);
    const byDate = await run(w.owner, w.budgetId, {
      filters: { type: "expense" },
      groupBy: "none",
      measure: "rows",
      sort: { by: "date", dir: "asc" },
      limit: 1,
    });
    expect(byDate.rows).toHaveLength(1);
    expect(byDate.rows[0].date).toBe("2026-11-02");
    const newest = await run(w.owner, w.budgetId, {
      filters: { type: "expense" },
      groupBy: "none",
      measure: "rows",
    });
    expect(newest.rows[0].date).toBe("2026-11-14");
    expect(newest.rows).toHaveLength(5);
    expect(newest.series).toEqual([]);
  });

  it("refuses a range with too many buckets, only in that slot", async () => {
    const r = await call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        today: TODAY,
        queries: [
          { source: "transactions", groupBy: "none", measure: "count" },
          {
            source: "transactions",
            groupBy: "day",
            measure: "sum",
            filters: { dateRange: { from: "2000-01-01", to: "2026-11-14" } },
            dateRangeLocked: true,
          },
        ],
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.results[0].series[0].value).toBeDefined();
    expect(r.body.results[1].error.message).toMatch(/buckets/);
  });
});

describe("M6-U-5 budget versus actual", () => {
  beforeAll(async () => {
    await call("setCategoryTarget", {
      user: w.owner,
      params: { budgetId: w.budgetId, categoryId: w.g },
      body: { amountCents: 3000 },
    });
    await call("setCategoryTarget", {
      user: w.owner,
      params: { budgetId: w.budgetId, categoryId: w.travel },
      body: { amountCents: 10000 },
    });
  });
  const bva = (dateRange: object) =>
    call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        today: TODAY,
        queries: [{ source: "category_targets", filters: { dateRange } }],
      },
    }).then(r =>
      Object.fromEntries(
        r.body.results[0].series.map((p: any) => [p.label, p]),
      ),
    );

  it("a whole month uses the full target", async () => {
    const s = await bva({ preset: "this_month" });
    expect(s.Groceries).toMatchObject({
      value: 3500,
      target: 3000,
      remaining: -500,
    });
    expect(s.Travel).toMatchObject({
      value: 0,
      target: 10000,
      remaining: 10000,
    }); // target, no spending
    expect(s.Dining).toEqual({ key: w.d, label: "Dining", value: 1800 }); // spending, no target
    expect(s.Uncategorized).toMatchObject({ value: 700 });
    expect(s.Uncategorized.target).toBeUndefined();
  });

  it("a partial month is pro-rated by day", async () => {
    const half = await bva({ from: "2026-11-01", to: "2026-11-15" });
    expect(half.Groceries).toMatchObject({ target: 1500, value: 3500 });
    expect(half.Travel).toMatchObject({ target: 5000 });
    const across = await bva({ from: "2026-10-16", to: "2026-11-15" }); // 16/31 + 15/30 months
    expect(across.Groceries.target).toBe(Math.round(3000 * (16 / 31 + 0.5)));
    expect(across.Groceries.value).toBe(5500);
  });

  it("targets can be changed and removed", async () => {
    expect(
      (
        await call<any>("listCategoryTargets", {
          user: w.viewer,
          params: { budgetId: w.budgetId },
        })
      ).body.items,
    ).toHaveLength(2);
    await call("deleteCategoryTarget", {
      user: w.owner,
      params: { budgetId: w.budgetId, categoryId: w.travel },
    });
    expect(
      (
        await call<any>("listCategoryTargets", {
          user: w.owner,
          params: { budgetId: w.budgetId },
        })
      ).body.items,
    ).toHaveLength(1);
    // A foreign category is refused.
    const foreign = await call("setCategoryTarget", {
      user: w.owner,
      params: { budgetId: w.budgetId, categoryId: other.catId },
      body: { amountCents: 1 },
    });
    expect(foreign.status).toBe(404);
  });
});

describe("M6-U-6 the classic template matches reports/summary", () => {
  it("produces the same numbers as the fixed M1 dashboard", async () => {
    const classic = dashboardTemplates.find(t => t.id === "classic")!;
    const queries = classic.doc.widgets.map(x => x.spec.query);
    const r = await call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: { queries, today: TODAY, dateRange: classic.doc.dateRange },
    });
    expect(r.body.results.every((s: any) => !s.error)).toBe(true);
    const summary = (
      await call<any>("reportSummary", {
        user: w.owner,
        params: { budgetId: w.budgetId },
        query: { from: "2026-11-01", to: "2026-11-30" },
      })
    ).body;
    const [income, expenses, count, net, pie, table, recent] = r.body.results;
    expect(income.series[0].value).toBe(summary.totals.incomeCents);
    expect(expenses.series[0].value).toBe(summary.totals.expenseCents);
    expect(count.series[0].value).toBe(summary.totals.expenseCount);
    expect(net.series[0].value).toBe(summary.totals.netCents);
    const bySummary = Object.fromEntries(
      summary.categories.map((c: any) => [c.name, c.totalCents]),
    );
    expect(values(pie)).toEqual(bySummary);
    expect(values(table)).toEqual(bySummary);
    expect(recent.rows).toHaveLength(5);
  });
});

describe("M6-AZ authz and isolation", () => {
  it("M6-AZ-2 foreign category ids match nothing and look like unknown ids", async () => {
    const q = (id: string) =>
      run(w.owner, w.budgetId, {
        filters: { categoryIds: [id] },
        groupBy: "category",
        measure: "sum",
      });
    const foreign = await q(other.catId);
    const unknown = await q("00000000-0000-4000-8000-0000000000ff");
    expect(foreign).toEqual(unknown);
    expect(foreign.series).toEqual([]);
    const excluded = await run(w.owner, w.budgetId, {
      filters: { type: "expense", excludeCategoryIds: [other.catId] },
      groupBy: "none",
      measure: "sum",
    });
    expect(excluded.series[0].value).toBe(6000); // excluding a foreign id changes nothing
    const targets = await call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        today: TODAY,
        queries: [
          {
            source: "category_targets",
            filters: { categoryIds: [other.catId] },
          },
        ],
      },
    });
    expect(targets.body.results[0].series).toEqual([]);
  });

  it("M6-AZ-3 a budgetId or any unknown field is a 422", async () => {
    const post = (body: unknown) =>
      call("queryWidgets", {
        user: w.owner,
        params: { budgetId: w.budgetId },
        body,
      });
    const q = { source: "transactions", groupBy: "none", measure: "sum" };
    expect(
      (await post({ queries: [q], budgetId: other.budgetId })).status,
    ).toBe(422);
    expect(
      (await post({ queries: [{ ...q, budgetId: other.budgetId }] })).status,
    ).toBe(422);
    expect(
      (
        await post({
          queries: [{ ...q, filters: { budgetId: other.budgetId } }],
        })
      ).status,
    ).toBe(422);
    expect((await post({ queries: [{ ...q, sql: "select 1" }] })).status).toBe(
      422,
    );
    expect((await post({ queries: [] })).status).toBe(422);
  });

  it("M6-AZ-4 each budget sees only its own totals, for every groupBy and measure", async () => {
    for (const groupBy of [
      "none",
      "category",
      "type",
      "day",
      "week",
      "month",
      "year",
    ]) {
      for (const measure of ["sum", "count", "avg", "net"]) {
        const filters = { dateRange: { from: "2026-11-01", to: "2026-11-30" } };
        const a = await run(w.owner, w.budgetId, { groupBy, measure, filters });
        const b = await run(other.user, other.budgetId, {
          groupBy,
          measure,
          filters,
        });
        const total = (res: any) =>
          res.series.reduce((s: number, p: any) => s + p.value, 0);
        const labels = (res: any) =>
          res.series.filter((p: any) => p.value !== 0).map((p: any) => p.label);
        expect(labels(b).join()).not.toMatch(/Groceries|Dining/);
        expect(labels(a).join()).not.toMatch(/Other cat/);
        if (measure === "sum" && groupBy === "none") {
          expect(total(a)).toBe(406000 - 0 + 0 - 0 + 0); // 6000 expenses + 400000 income
          expect(total(b)).toBe(123);
        }
        if (measure === "count" && groupBy === "none") {
          expect(total(a)).toBe(6);
          expect(total(b)).toBe(1);
        }
      }
    }
    const rowsB = await run(other.user, other.budgetId, {
      groupBy: "none",
      measure: "rows",
    });
    expect(rowsB.rows.map((r: any) => r.name)).toEqual(["Theirs"]);
  });

  it("M6-AZ-5 a viewer can query and manage their own dashboards, not set targets", async () => {
    expect(
      (await run(w.viewer, w.budgetId, { groupBy: "none", measure: "count" }))
        .series[0].value,
    ).toBe(6);
    const created = await call<any>("createDashboard", {
      user: w.viewer,
      params: { budgetId: w.budgetId },
      body: { name: "Mine", templateId: "budget-check" },
    });
    expect(created.status).toBe(201);
    expect(
      (
        await call("setCategoryTarget", {
          user: w.viewer,
          params: { budgetId: w.budgetId, categoryId: w.g },
          body: { amountCents: 1 },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("deleteCategoryTarget", {
          user: w.viewer,
          params: { budgetId: w.budgetId, categoryId: w.g },
        })
      ).status,
    ).toBe(403);
  });

  it("M6-AZ-6 the compiler builds no SQL text from spec values", () => {
    const file = readFileSync(
      join(__dirname, "../../../packages/core/src/widgets/query.ts"),
      "utf8",
    );
    expect(file).not.toMatch(/sql\.raw|\.raw\(/);
    // Every `sql` template may reference columns and constants only, never the query, filters or spec.
    // M10: `netContribution` and `isFlow` are the shared ledger fragments, checked below.
    const templates = [...file.matchAll(/sql(?:<[^>]*>)?`([^`]*)`/g)].map(
      m => m[1] ?? "",
    );
    expect(templates.length).toBeGreaterThan(5);
    for (const body of templates) {
      for (const [, expr] of body.matchAll(/\$\{([^}]*)\}/g))
        expect(expr, `sql fragment interpolates ${expr}`).toMatch(
          /^(t|schema)\.[A-Za-z.]+$|^sum\(t\.amountCents\)$|^count\(\)$|^netContribution$|^isFlow$/,
        );
    }
    // M10: the ledger fragments interpolate only columns and the FLOW_SIGN/SOURCE_LEG_SIGN entries.
    const ledger = readFileSync(
      join(__dirname, "../../../packages/core/src/reports/ledger-sql.ts"),
      "utf8",
    );
    expect(ledger).not.toMatch(/sql\.raw|\.raw\(/);
    for (const [, body] of ledger.matchAll(/sql(?:<[^>]*>)?`([^`]*)`/g))
      for (const [, expr] of (body ?? "").matchAll(/\$\{([^}]*)\}/g))
        expect(expr, `ledger fragment interpolates ${expr}`).toMatch(
          /^t\.[A-Za-z]+$|^(type|sign)$|^sql\.join\(whens, sql` `\)$/,
        );
  });
});

describe("dashboards", () => {
  const dash = (user: TestUser, budgetId: string) =>
    call<any>("listDashboards", { user, params: { budgetId } });

  it("M6-API-1 create from a template, get, replace, delete, defaults and the cap", async () => {
    const u = await createUser("dash");
    const list = await dash(u, u.budgetId);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      name: "Dashboard",
      isDefault: true,
    });
    expect(list.body.items[0].doc.widgets).toHaveLength(7);

    const created = await call<any>("createDashboard", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { name: "Trends", templateId: "monthly-trends" },
    });
    expect(created.body.isDefault).toBe(false);
    expect(created.body.doc.widgets).toHaveLength(2);
    // Widget ids are fresh copies, not the template's.
    expect(created.body.doc.widgets[0].id).not.toBe(
      dashboardTemplates[1]!.doc.widgets[0]!.id,
    );

    const got = await call<any>("getDashboard", {
      user: u,
      params: { budgetId: u.budgetId, dashboardId: created.body.id },
    });
    expect(got.body.name).toBe("Trends");

    const replaced = await call<any>("replaceDashboard", {
      user: u,
      params: { budgetId: u.budgetId, dashboardId: created.body.id },
      body: {
        name: "Renamed",
        isDefault: true,
        doc: created.body.doc,
        updatedAt: got.body.updatedAt,
      },
    });
    expect(replaced.body).toMatchObject({ name: "Renamed", isDefault: true });
    const after = await dash(u, u.budgetId);
    expect(after.body.items.filter((d: any) => d.isDefault)).toHaveLength(1);
    expect(after.body.items.find((d: any) => d.isDefault).id).toBe(
      created.body.id,
    );

    // Deleting the default promotes another.
    expect(
      (
        await call("deleteDashboard", {
          user: u,
          params: { budgetId: u.budgetId, dashboardId: created.body.id },
        })
      ).status,
    ).toBe(204);
    const left = await dash(u, u.budgetId);
    expect(left.body.items).toHaveLength(1);
    expect(left.body.items[0].isDefault).toBe(true);

    // The 21st is refused.
    for (let i = 0; i < 19; i++)
      expect(
        (
          await call("createDashboard", {
            user: u,
            params: { budgetId: u.budgetId },
            body: { name: `D${i}` },
          })
        ).status,
      ).toBe(201);
    expect(
      (
        await call("createDashboard", {
          user: u,
          params: { budgetId: u.budgetId },
          body: { name: "one too many" },
        })
      ).status,
    ).toBe(409);
  });

  it("M6-API-2 a stale PUT is 409 and does not overwrite", async () => {
    const u = await createUser("stale");
    const [d] = (await dash(u, u.budgetId)).body.items;
    const put = (name: string, updatedAt: string) =>
      call<any>("replaceDashboard", {
        user: u,
        params: { budgetId: u.budgetId, dashboardId: d.id },
        body: { name, isDefault: true, doc: d.doc, updatedAt },
      });
    const first = await put("First", d.updatedAt);
    expect(first.status).toBe(200);
    const stale = await put("Second", d.updatedAt); // still holds the old updatedAt
    expect(stale.status).toBe(409);
    const now = await call<any>("getDashboard", {
      user: u,
      params: { budgetId: u.budgetId, dashboardId: d.id },
    });
    expect(now.body.name).toBe("First");
  });

  it("M6-API-3 an invalid widget spec is 422 and names the widget and field", async () => {
    const u = await createUser("invalid");
    const [d] = (await dash(u, u.budgetId)).body.items;
    const doc = structuredClone(d.doc);
    doc.widgets[2].spec.query.groupBy = "category"; // the third widget is a stat
    const r = await call<any>("replaceDashboard", {
      user: u,
      params: { budgetId: u.budgetId, dashboardId: d.id },
      body: { name: "X", isDefault: true, doc, updatedAt: d.updatedAt },
    });
    expect(r.status).toBe(422);
    const issue = r.body.error.details.find((i: any) =>
      i.path.includes("groupBy"),
    );
    expect(issue.path).toEqual([
      "doc",
      "widgets",
      2,
      "spec",
      "query",
      "groupBy",
    ]);
    expect(issue.message).toMatch(/stat/);
    const unchanged = await call<any>("getDashboard", {
      user: u,
      params: { budgetId: u.budgetId, dashboardId: d.id },
    });
    expect(unchanged.body.doc.widgets[2].spec.query.groupBy).toBe("none");
  });

  it("M6-API-4 a batch of 40 works, 41 is refused", async () => {
    const q = { source: "transactions", groupBy: "none", measure: "count" };
    const ok = await call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: { queries: Array(40).fill(q), today: TODAY },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.results).toHaveLength(40);
    expect(
      (
        await call("queryWidgets", {
          user: w.owner,
          params: { budgetId: w.budgetId },
          body: { queries: Array(41).fill(q) },
        })
      ).status,
    ).toBe(422);
  });

  it("M6-API-5 the dashboard range overrides widget ranges except locked ones", async () => {
    const base = {
      source: "transactions",
      groupBy: "none",
      measure: "sum",
      filters: { type: "expense", dateRange: { preset: "this_month" } },
    };
    const r = await call<any>("queryWidgets", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        today: TODAY,
        dateRange: { from: "2026-10-01", to: "2026-10-31" },
        queries: [base, { ...base, dateRangeLocked: true }],
      },
    });
    expect(r.body.results[0].series[0].value).toBe(7000); // followed the dashboard: October
    expect(r.body.results[0].range).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(r.body.results[1].series[0].value).toBe(6000); // locked: November
  });

  it("M6-API-6 concurrent first visits create exactly one default", async () => {
    const u = await createUser("race");
    const results = await Promise.all(
      Array.from({ length: 6 }, () => dash(u, u.budgetId)),
    );
    expect(results.every(r => r.status === 200)).toBe(true);
    const rows = await db()
      .select()
      .from(schema.dashboards)
      .where(
        and(
          eq(schema.dashboards.userId, u.id),
          eq(schema.dashboards.budgetId, u.budgetId),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.isDefault).toBe(true);
  });

  it("M6-API-7 removing a member deletes their dashboards for that budget", async () => {
    const owner = await createUser("o");
    const member = await createUser("m");
    await inviteAndAccept(owner, owner.budgetId, member, "editor");
    await dash(member, owner.budgetId);
    await dash(member, member.budgetId); // their own budget's dashboard stays
    const count = (budgetId: string) =>
      db()
        .select()
        .from(schema.dashboards)
        .where(
          and(
            eq(schema.dashboards.userId, member.id),
            eq(schema.dashboards.budgetId, budgetId),
          ),
        );
    expect(await count(owner.budgetId)).toHaveLength(1);
    await call("removeMember", {
      user: owner,
      params: { budgetId: owner.budgetId, userId: member.id },
    });
    expect(await count(owner.budgetId)).toHaveLength(0);
    expect(await count(member.budgetId)).toHaveLength(1);
  });

  it("M6-AZ-1 another member's dashboard in a shared budget is 404 to read, replace or delete", async () => {
    const [mine] = (await dash(w.owner, w.budgetId)).body.items;
    const params = { budgetId: w.budgetId, dashboardId: mine.id };
    expect(
      (await call("getDashboard", { user: w.viewer, params })).status,
    ).toBe(404);
    expect(
      (
        await call("replaceDashboard", {
          user: w.viewer,
          params,
          body: {
            name: "Hijack",
            isDefault: false,
            doc: mine.doc,
            updatedAt: new Date(Date.now() + 1e5).toISOString(),
          },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call("deleteDashboard", { user: w.viewer, params })).status,
    ).toBe(404);
    expect(
      (await dash(w.viewer, w.budgetId)).body.items.map((d: any) => d.id),
    ).not.toContain(mine.id);
    expect(
      (await call<any>("getDashboard", { user: w.owner, params })).body.name,
    ).toBe(mine.name);
  });

  it("validates a spec without running it", async () => {
    const ok = await call<any>("validateWidget", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        spec: {
          type: "stat",
          title: "T",
          query: { source: "transactions", groupBy: "none", measure: "sum" },
        },
      },
    });
    expect(ok.body).toEqual({ valid: true, issues: [] });
    const bad = await call<any>("validateWidget", {
      user: w.owner,
      params: { budgetId: w.budgetId },
      body: {
        spec: {
          type: "line",
          title: "T",
          query: {
            source: "transactions",
            groupBy: "category",
            measure: "sum",
          },
        },
      },
    });
    expect(bad.body.valid).toBe(false);
    expect(bad.body.issues[0].path).toEqual(["query", "groupBy"]);
  });

  it("serves widget types and templates to any signed-in user", async () => {
    const types = await call<any>("widgetTypes", { user: w.viewer });
    expect(types.body.items.map((t: any) => t.type)).toEqual([
      "stat",
      "pie",
      "bar",
      "line",
      "table",
      "budget-vs-actual",
    ]);
    expect(types.body.items[0].schema).toBeTruthy();
    expect((await call("widgetTypes")).status).toBe(401);
    expect(
      (await call<any>("listDashboardTemplates", { user: w.viewer })).body
        .items,
    ).toHaveLength(3);
  });
});
