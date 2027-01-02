import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import {
  ledgerResult,
  type CompareResponse,
  type FundsResponse,
  type LedgerResponse,
  type SummaryResponse,
} from "@kash/contract";
import { requireBudgetRole, type Actor, type BudgetContext } from "../authz";
import { validationFailed } from "../errors";
import { daysInclusive } from "../dates";
import {
  compare,
  ledgerSides,
  summarize,
  summarizePeriod,
  type ReportRow,
} from "../reports";
import { fundFigures } from "../reports/funds";
import {
  defaultAccountId,
  legTotals,
  loadAccountRows,
} from "./ledger-accounts";

function assertRange(from: string, to: string, prefix: string): void {
  if (from > to) {
    throw validationFailed("from must not be after to", [
      { path: [`${prefix}from`], message: "from is after to" },
    ]);
  }
}

async function loadRows(
  ctx: BudgetContext,
  from: string,
  to: string,
): Promise<ReportRow[]> {
  const t = schema.transactions;
  return ctx.db
    .select({
      id: t.id,
      type: t.type,
      name: t.name,
      amountCents: t.amountCents,
      date: t.date,
      categoryId: t.categoryId,
    })
    .from(t)
    .where(
      and(
        eq(t.budgetId, ctx.budgetId),
        sql`${t.date} >= ${from}`,
        sql`${t.date} <= ${to}`,
      ),
    );
}

async function loadNames(ctx: BudgetContext): Promise<Map<string, string>> {
  const rows = await ctx.db
    .select({ id: schema.categories.id, name: schema.categories.name })
    .from(schema.categories)
    .where(eq(schema.categories.budgetId, ctx.budgetId));
  return new Map(rows.map(r => [r.id, r.name]));
}

/** Every category-to-account link of the budget, by category name, with its monthly target. */
async function loadFunds(ctx: BudgetContext) {
  const F = schema.categoryFunds;
  const C = schema.categories;
  const A = schema.accounts;
  const G = schema.categoryTargets;
  return ctx.db
    .select({
      categoryId: F.categoryId,
      categoryName: C.name,
      startDate: F.startDate,
      account: {
        id: A.id,
        openingBalanceCents: A.openingBalanceCents,
        openingDate: A.openingDate,
      },
      monthlyTargetCents: G.amountCents,
    })
    .from(F)
    .innerJoin(C, eq(C.id, F.categoryId))
    .innerJoin(A, eq(A.id, F.accountId))
    .leftJoin(
      G,
      and(
        eq(G.budgetId, F.budgetId),
        eq(G.categoryId, F.categoryId),
        eq(G.period, "month"),
      ),
    )
    .where(eq(F.budgetId, ctx.budgetId))
    .orderBy(asc(sql`lower(${C.name})`), asc(C.id));
}

/** Every row that touches one of the accounts or carries one of the categories, of any date. */
async function loadFundRows(
  ctx: BudgetContext,
  accountIds: string[],
  categoryIds: string[],
) {
  const t = schema.transactions;
  return ctx.db
    .select({
      type: t.type,
      amountCents: t.amountCents,
      date: t.date,
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      categoryId: t.categoryId,
    })
    .from(t)
    .where(
      and(
        eq(t.budgetId, ctx.budgetId),
        or(
          inArray(t.accountId, accountIds),
          inArray(t.toAccountId, accountIds),
          inArray(t.categoryId, categoryIds),
        ),
      ),
    );
}

export function reportService(db: Database) {
  return {
    async summary(
      actor: Actor,
      budgetId: string,
      q: { from: string; to: string; excludeCategoryIds: string[] },
    ): Promise<SummaryResponse> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      assertRange(q.from, q.to, "");
      const [rows, names] = await Promise.all([
        loadRows(ctx, q.from, q.to),
        loadNames(ctx),
      ]);
      return summarize(
        rows,
        { from: q.from, to: q.to },
        names,
        q.excludeCategoryIds,
      );
    },

    async compare(
      actor: Actor,
      budgetId: string,
      q: { aFrom: string; aTo: string; bFrom: string; bTo: string },
    ): Promise<CompareResponse> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      assertRange(q.aFrom, q.aTo, "a");
      assertRange(q.bFrom, q.bTo, "b");
      const [rowsA, rowsB, names] = await Promise.all([
        loadRows(ctx, q.aFrom, q.aTo),
        loadRows(ctx, q.bFrom, q.bTo),
        loadNames(ctx),
      ]);
      const periodA = summarizePeriod(
        rowsA,
        { from: q.aFrom, to: q.aTo },
        names,
      );
      const periodB = summarizePeriod(
        rowsB,
        { from: q.bFrom, to: q.bTo },
        names,
      );
      return { periodA, periodB, comparison: compare(periodA, periodB) };
    },

    /** Savings funds (ADR-0019) for a calendar year, or all time without one. */
    async funds(
      actor: Actor,
      budgetId: string,
      q: { year?: number | undefined },
    ): Promise<FundsResponse> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      const year = q.year ?? null;
      const funds = await loadFunds(ctx);
      const rows =
        funds.length === 0
          ? []
          : await loadFundRows(
              ctx,
              funds.map(f => f.account.id),
              funds.map(f => f.categoryId),
            );
      return {
        year,
        funds: funds.map(f => ({
          categoryId: f.categoryId,
          categoryName: f.categoryName,
          accountId: f.account.id,
          startDate: f.startDate,
          ...fundFigures(f, rows, year),
        })),
      };
    },

    /** M10: the ledger for a range. Sum of the accounts' `changeCents` plus `beforeOpeningCents` is the net. */
    async ledger(
      actor: Actor,
      budgetId: string,
      q: { from: string; to: string },
    ): Promise<LedgerResponse> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      assertRange(q.from, q.to, "");
      await defaultAccountId(ctx);
      const [rows, names, accounts, legs] = await Promise.all([
        loadRows(ctx, q.from, q.to),
        loadNames(ctx),
        loadAccountRows(ctx),
        legTotals(ctx, { from: q.from, to: q.to }),
      ]);
      const { income, expense } = ledgerSides(rows, names);
      const transfers = rows.filter(r => r.type === "transfer");
      const netCents = income.totalCents - expense.totalCents;
      let beforeOpeningCents = 0;
      const accountLines = accounts.map(a => {
        const l = legs.get(a.id);
        beforeOpeningCents += l?.preOpening ?? 0;
        const start = a.openingBalanceCents + (l?.before ?? 0);
        const change = l?.during ?? 0;
        return {
          id: a.id,
          name: a.name,
          kind: a.kind,
          isActive: a.isActive,
          isDefault: a.isDefault,
          startBalanceCents: start,
          endBalanceCents: start + change,
          changeCents: change,
          inCents: l?.inDuring ?? 0,
          outCents: l?.outDuring ?? 0,
        };
      });
      return {
        range: { from: q.from, to: q.to, days: daysInclusive(q.from, q.to) },
        income,
        expense,
        netCents,
        result: ledgerResult(netCents),
        transfers: {
          count: transfers.length,
          totalCents: transfers.reduce((s, r) => s + r.amountCents, 0),
        },
        accounts: accountLines,
        beforeOpeningCents,
      };
    },
  };
}
