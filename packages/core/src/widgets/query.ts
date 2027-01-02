/**
 * Widget query compiler and executor (ADR-0003, ADR-0010).
 *
 * Queries are built with Drizzle's builder from enumerated fields only. No spec value is ever
 * spliced into SQL text: values are bound parameters, and the only `sql` fragments below are
 * fixed expressions over columns. The budget id comes from the authorised context, never from
 * the spec (a test, M6-AZ-6, scans this file).
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  min,
  notInArray,
  or,
  sql,
  sum,
  type SQL,
} from "drizzle-orm";
import { schema } from "@kash/db";
import type {
  QueryResult,
  TargetsQuery,
  TransactionsQuery,
} from "@kash/contract";
import type { BudgetContext } from "../authz";
import { validationFailed } from "../errors";
import { isFlow, netContribution } from "../reports/ledger-sql";
import {
  bucketKeys,
  monthOverlaps,
  previousPeriod,
  previousYear,
  type ResolvedRange,
} from "../dates";

export const MAX_BUCKETS = 1000;
export const DEFAULT_LIMIT = 100;
const t = schema.transactions;

type Point = QueryResult["series"][number];

const escapeLike = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`);

function conditions(
  ctx: BudgetContext,
  f: TransactionsQuery["filters"],
  range: ResolvedRange,
): SQL[] {
  const out: SQL[] = [
    eq(t.budgetId, ctx.budgetId),
    gte(t.date, range.from),
    lte(t.date, range.to),
  ];
  // Transfers are neither income nor expense: only a query that asks for them sees them (ADR-0015).
  // "expense" means the expense side: purchases and the refunds that take them back.
  if (f.type === "expense") out.push(inArray(t.type, ["expense", "refund"]));
  else if (f.type) out.push(eq(t.type, f.type));
  else out.push(isFlow);
  if (f.accountId)
    out.push(
      or(eq(t.accountId, f.accountId), eq(t.toAccountId, f.accountId)) as SQL,
    );
  if (f.categoryIds) {
    const ids = f.categoryIds.filter((x): x is string => x !== null);
    const parts: SQL[] = [];
    if (ids.length) parts.push(inArray(t.categoryId, ids));
    if (ids.length !== f.categoryIds.length) parts.push(isNull(t.categoryId));
    // An empty list matches nothing, which is also what foreign ids do.
    out.push(parts.length ? (or(...parts) as SQL) : sql`false`);
  }
  if (f.excludeCategoryIds?.length)
    out.push(
      or(
        isNull(t.categoryId),
        notInArray(t.categoryId, f.excludeCategoryIds),
      ) as SQL,
    );
  if (f.amountCents?.min !== undefined)
    out.push(gte(t.amountCents, f.amountCents.min));
  if (f.amountCents?.max !== undefined)
    out.push(lte(t.amountCents, f.amountCents.max));
  if (f.nameContains)
    out.push(ilike(t.name, `%${escapeLike(f.nameContains)}%`));
  return out;
}

const keyExpr = {
  category: sql<string | null>`${t.categoryId}::text`,
  type: sql<string>`${t.type}::text`,
  account: sql<string>`${t.accountId}::text`,
  day: sql<string>`${t.date}::text`,
  week: sql<string>`date_trunc('week', ${t.date})::date::text`,
  month: sql<string>`to_char(${t.date}, 'YYYY-MM')`,
  year: sql<string>`to_char(${t.date}, 'YYYY')`,
} as const;

const valueExpr = {
  sum: sql<number>`coalesce(${sum(t.amountCents)}, 0)::bigint`,
  // The shared ledger rule (FLOW_SIGN): +income and refunds, -expense, transfers 0.
  net: sql<number>`coalesce(sum(${netContribution}), 0)::bigint`,
  count: sql<number>`${count()}::bigint`,
  avg: sql<number>`coalesce(round(avg(${t.amountCents})), 0)::bigint`,
} as const;

/**
 * The same, with refunds folded into the expense side: they lower `sum` and `avg` (net spending
 * per purchase, 0 with no purchase), are not counted, and group by type as expense.
 */
const foldedKeyExpr = {
  ...keyExpr,
  type: sql<string>`case when ${t.type}::text = 'refund' then 'expense' else ${t.type}::text end`,
} as const;

const foldedValueExpr = {
  ...valueExpr,
  sum: sql<number>`coalesce(sum(case when ${t.type}::text = 'refund' then -${t.amountCents} else ${t.amountCents} end), 0)::bigint`,
  count: sql<number>`(count(*) filter (where ${t.type}::text <> 'refund'))::bigint`,
  avg: sql<number>`coalesce(round(sum(case when ${t.type}::text = 'refund' then -${t.amountCents} else ${t.amountCents} end) / nullif(count(*) filter (where ${t.type}::text <> 'refund'), 0)), 0)::bigint`,
} as const;

/** A query for `type: "refund"` describes the refunds themselves, so there they are plain rows. */
const expressions = (type: TransactionsQuery["filters"]["type"]) =>
  type === "refund"
    ? { key: keyExpr, value: valueExpr }
    : { key: foldedKeyExpr, value: foldedValueExpr };

export async function categoryNames(
  ctx: BudgetContext,
): Promise<Map<string, string>> {
  const rows = await ctx.db
    .select({ id: schema.categories.id, name: schema.categories.name })
    .from(schema.categories)
    .where(eq(schema.categories.budgetId, ctx.budgetId));
  return new Map(rows.map(r => [r.id, r.name]));
}

export async function accountNames(
  ctx: BudgetContext,
): Promise<Map<string, string>> {
  const rows = await ctx.db
    .select({ id: schema.accounts.id, name: schema.accounts.name })
    .from(schema.accounts)
    .where(eq(schema.accounts.budgetId, ctx.budgetId));
  return new Map(rows.map(r => [r.id, r.name]));
}

/** The budget's first transaction date, for the `all_time` preset. */
export async function earliestDate(
  ctx: BudgetContext,
): Promise<string | undefined> {
  const [r] = await ctx.db
    .select({ d: min(t.date) })
    .from(t)
    .where(eq(t.budgetId, ctx.budgetId));
  return r?.d ?? undefined;
}

interface Names {
  categories: Map<string, string>;
  accounts: Map<string, string>;
}

const TYPE_LABEL: Record<string, string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
};

const labelOf = (group: string, key: string | null, names: Names): string => {
  if (group === "category")
    return key ? (names.categories.get(key) ?? "Unknown") : "Uncategorized";
  if (group === "account")
    return key ? (names.accounts.get(key) ?? "Unknown") : "Unknown";
  if (group === "type") return TYPE_LABEL[key ?? ""] ?? "Expense";
  return key ?? "";
};

async function grouped(
  ctx: BudgetContext,
  q: TransactionsQuery,
  range: ResolvedRange,
  names: Names,
): Promise<Point[]> {
  const where = and(...conditions(ctx, q.filters, range));
  const expr = expressions(q.filters.type);
  const value = expr.value[q.measure as keyof typeof expr.value];

  if (q.groupBy === "none") {
    const [row] = await ctx.db.select({ value }).from(t).where(where);
    return [{ key: "all", label: "Total", value: Number(row?.value ?? 0) }];
  }

  const group = q.groupBy;
  const key = expr.key[group];
  const isTime =
    group === "day" ||
    group === "week" ||
    group === "month" ||
    group === "year";
  if (isTime && q.sort?.by !== "value") {
    const n = bucketKeys(group, range.from, range.to).length;
    if (n > MAX_BUCKETS)
      throw validationFailed(
        `This range has ${n} ${group} buckets; the maximum is ${MAX_BUCKETS}. Use a coarser groupBy or a shorter range.`,
      );
  }
  const rows = await ctx.db
    .select({ key, value })
    .from(t)
    .where(where)
    .groupBy(key)
    .orderBy(
      q.sort?.by === "value"
        ? q.sort.dir === "asc"
          ? asc(value)
          : desc(value)
        : q.sort?.by === "key" && q.sort.dir === "desc"
          ? desc(key)
          : asc(key),
    );
  let points: Point[] = rows.map(r => ({
    key: r.key ?? "uncategorized",
    label: labelOf(group, r.key, names),
    value: Number(r.value),
  }));

  if (isTime) {
    // Missing buckets are zero, so a line has no gaps.
    const have = new Map(points.map(p => [p.key, p]));
    const all = bucketKeys(group, range.from, range.to);
    if (all.length > MAX_BUCKETS)
      throw validationFailed(`More than ${MAX_BUCKETS} buckets in this range`);
    if (!q.sort || q.sort.by === "key") {
      points = all.map(k => have.get(k) ?? { key: k, label: k, value: 0 });
      if (q.sort?.dir === "desc") points.reverse();
    }
  }
  const limit = q.limit ?? (isTime ? MAX_BUCKETS : DEFAULT_LIMIT);
  return points.slice(0, limit);
}

async function rowsQuery(
  ctx: BudgetContext,
  q: TransactionsQuery,
  range: ResolvedRange,
): Promise<NonNullable<QueryResult["rows"]>> {
  const dir = q.sort?.dir ?? "desc";
  const by = q.sort?.by === "amount" ? t.amountCents : t.date;
  const rows = await ctx.db
    .select({
      id: t.id,
      date: t.date,
      name: t.name,
      type: t.type,
      categoryId: t.categoryId,
      category: schema.categories.name,
      accountId: t.accountId,
      amountCents: t.amountCents,
    })
    .from(t)
    .leftJoin(
      schema.categories,
      and(
        eq(schema.categories.id, t.categoryId),
        eq(schema.categories.budgetId, ctx.budgetId),
      ),
    )
    .where(and(...conditions(ctx, q.filters, range)))
    .orderBy(dir === "asc" ? asc(by) : desc(by), asc(t.id))
    .limit(q.limit ?? DEFAULT_LIMIT);
  return rows;
}

/** Run a transactions query for an already resolved range. */
export async function runTransactionsQuery(
  ctx: BudgetContext,
  q: TransactionsQuery,
  range: ResolvedRange,
): Promise<QueryResult> {
  const [categories, accounts] = await Promise.all([
    categoryNames(ctx),
    accountNames(ctx),
  ]);
  const names: Names = { categories, accounts };
  if (q.measure === "rows") {
    return {
      series: [],
      rows: await rowsQuery(ctx, q, range),
      unit: "cents",
      range,
    };
  }
  const unit = q.measure === "count" ? "count" : "cents";
  const series = await grouped(ctx, q, range, names);
  const result: QueryResult = { series, unit, range };
  if (q.compare) {
    const compareRange =
      q.compare === "previous_year"
        ? previousYear(range)
        : previousPeriod(range);
    const other = await grouped(ctx, q, compareRange, names);
    const g = q.groupBy;
    const isTime = g === "day" || g === "week" || g === "month" || g === "year";
    // Time buckets of the earlier period are matched to the current ones by position.
    result.compare = isTime
      ? other.map((p, i) => ({
          ...p,
          key: series[i]?.key ?? p.key,
          label: series[i]?.label ?? p.label,
        }))
      : other;
    result.compareRange = compareRange;
  }
  return result;
}

/** Budget vs actual: monthly targets, pro-rated by day for partial months. */
export async function runTargetsQuery(
  ctx: BudgetContext,
  q: TargetsQuery,
  range: ResolvedRange,
): Promise<QueryResult> {
  const names = await categoryNames(ctx);
  const ids = q.filters.categoryIds;
  const targetRows = await ctx.db
    .select({
      categoryId: schema.categoryTargets.categoryId,
      amountCents: schema.categoryTargets.amountCents,
    })
    .from(schema.categoryTargets)
    .where(
      and(
        eq(schema.categoryTargets.budgetId, ctx.budgetId),
        ids?.length
          ? inArray(schema.categoryTargets.categoryId, ids)
          : undefined,
      ),
    );
  const actualRows = await ctx.db
    .select({ key: t.categoryId, value: foldedValueExpr.sum })
    .from(t)
    .where(
      and(
        eq(t.budgetId, ctx.budgetId),
        inArray(t.type, ["expense", "refund"]),
        gte(t.date, range.from),
        lte(t.date, range.to),
        ids?.length ? inArray(t.categoryId, ids) : undefined,
      ),
    )
    .groupBy(t.categoryId);

  // Whole months count in full; a partial month counts its share of days.
  const overlaps = monthOverlaps(range.from, range.to);
  const factor = overlaps.reduce((acc, [, days, dim]) => acc + days / dim, 0);
  const targets = new Map(
    targetRows.map(r => [r.categoryId, Math.round(r.amountCents * factor)]),
  );
  const actual = new Map(
    actualRows.map(r => [r.key ?? "uncategorized", Number(r.value ?? 0)]),
  );

  const keys = new Set<string>([...targets.keys(), ...actual.keys()]);
  const series: Point[] = [...keys].map(key => {
    const value = actual.get(key) ?? 0;
    const target = targets.get(key);
    return {
      key,
      label:
        key === "uncategorized"
          ? "Uncategorized"
          : (names.get(key) ?? "Unknown"),
      value,
      ...(target === undefined ? {} : { target, remaining: target - value }),
    };
  });
  series.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return { series, unit: "cents", range };
}
