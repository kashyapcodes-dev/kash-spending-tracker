/**
 * Accounts inside a budget (M10, ADR-0015): where money sits. The budget stays the book and the
 * authz unit; every function here takes a `BudgetContext` or checks the role itself.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import {
  MAX_ACCOUNTS,
  type Account,
  type CreateAccountBody,
  type UpdateAccountBody,
} from "@kash/contract";
import {
  requireBudgetRole,
  type Actor,
  type BudgetContext,
  type Executor,
} from "../authz";
import { conflict, notFound, validationFailed } from "../errors";
import { sourceLegDelta } from "../reports/ledger-sql";
import { assertNotFundAccount } from "./funds";
import { duplicate, iso, isUniqueViolation } from "./util";

const A = schema.accounts;
const T = schema.transactions;

export const DEFAULT_ACCOUNT_NAME = "Main";

type AccountRow = typeof A.$inferSelect;

/** Insert the default account of a new budget. Used by budget creation and as a self-heal. */
export async function insertDefaultAccount(
  executor: Executor,
  budgetId: string,
  openingDate: string,
): Promise<AccountRow> {
  const [row] = await executor
    .insert(A)
    .values({
      budgetId,
      name: DEFAULT_ACCOUNT_NAME,
      kind: "checking",
      openingDate,
      isDefault: true,
    })
    .onConflictDoNothing()
    .returning();
  if (row) return row;
  // Lost a race (or the name is taken): use whatever default exists.
  const [existing] = await executor
    .select()
    .from(A)
    .where(and(eq(A.budgetId, budgetId), eq(A.isDefault, true)));
  if (!existing) throw conflict("Could not create the default account");
  return existing;
}

const utcToday = () => new Date().toISOString().slice(0, 10);

/** The budget's default account id. Creates one if a budget somehow has none. */
export async function defaultAccountId(
  ctx: BudgetContext,
  executor: Executor = ctx.db,
): Promise<string> {
  const [row] = await executor
    .select({ id: A.id })
    .from(A)
    .where(and(eq(A.budgetId, ctx.budgetId), eq(A.isDefault, true)));
  if (row) return row.id;
  return (await insertDefaultAccount(executor, ctx.budgetId, utcToday())).id;
}

/**
 * Every referenced account must belong to the budget in `ctx` (else 422, like a foreign category).
 * Accounts that receive new rows must be active.
 */
export async function assertAccountsInBudget(
  ctx: BudgetContext,
  executor: Executor,
  refs: readonly {
    path: (string | number)[];
    accountId: string | null | undefined;
  }[],
  opts: { requireActive?: boolean } = {},
): Promise<void> {
  const ids = [
    ...new Set(refs.flatMap(r => (r.accountId ? [r.accountId] : []))),
  ];
  if (ids.length === 0) return;
  const found = await executor
    .select({ id: A.id, isActive: A.isActive })
    .from(A)
    .where(and(eq(A.budgetId, ctx.budgetId), inArray(A.id, ids)));
  const byId = new Map(found.map(f => [f.id, f]));
  const unknown = refs.filter(r => r.accountId && !byId.has(r.accountId));
  if (unknown.length > 0)
    throw validationFailed(
      "accountId does not belong to this budget",
      unknown.map(u => ({
        path: u.path,
        message: "Unknown account for this budget",
      })),
    );
  if (opts.requireActive) {
    const inactive = refs.filter(
      r => r.accountId && byId.get(r.accountId)?.isActive === false,
    );
    if (inactive.length > 0)
      throw validationFailed(
        "The account is inactive",
        inactive.map(u => ({ path: u.path, message: "Account is inactive" })),
      );
  }
}

/**
 * An account with no opening balance opens with its first transaction: when a row lands before
 * the opening date of such an account, the date moves back to it. (With a zero opening balance an
 * earlier opening date changes nothing for the rows already counted.) ADR-0015.
 */
export async function extendOpeningDates(
  ctx: BudgetContext,
  executor: Executor,
  rows: readonly {
    accountId: string;
    toAccountId?: string | null | undefined;
    date: string;
  }[],
): Promise<void> {
  const earliest = new Map<string, string>();
  const note = (id: string, d: string) => {
    const cur = earliest.get(id);
    if (!cur || d < cur) earliest.set(id, d);
  };
  for (const r of rows) {
    note(r.accountId, r.date);
    if (r.toAccountId) note(r.toAccountId, r.date);
  }
  for (const [id, d] of earliest)
    await executor
      .update(A)
      .set({ openingDate: d })
      .where(
        and(
          eq(A.id, id),
          eq(A.budgetId, ctx.budgetId),
          eq(A.openingBalanceCents, 0),
          sql`${A.openingDate} > ${d}::date`,
        ),
      );
}

export interface LegTotals {
  /** Legs dated on or after the opening date, up to `to` (all rows when `to` is null). */
  total: number;
  /** Legs on or after the opening date and before `from`. */
  before: number;
  /** Legs on or after the opening date, within [from, to]. */
  during: number;
  inDuring: number;
  outDuring: number;
  /** Legs within [from, to] dated before the opening date (in net, not in the balance). */
  preOpening: number;
  /** Rows that reference the account on either side. */
  count: number;
}

const zero = (): LegTotals => ({
  total: 0,
  before: 0,
  during: 0,
  inDuring: 0,
  outDuring: 0,
  preOpening: 0,
  count: 0,
});

/**
 * Per-account leg sums for the budget in `ctx`, from SQL. Source legs use `SOURCE_LEG_SIGN`;
 * a transfer's destination leg is +amount. Mirrors `accountBalance` in `@kash/contract`.
 */
export async function legTotals(
  ctx: BudgetContext,
  range: { from?: string | null; to?: string | null } = {},
): Promise<Map<string, LegTotals>> {
  const from = range.from ?? null;
  const to = range.to ?? null;
  const side = async (
    column: typeof T.accountId | typeof T.toAccountId,
    delta: SQL,
  ) => {
    const sinceOpening = sql`${T.date} >= ${A.openingDate}`;
    const inRange = sql`${T.date} >= ${from}::date and ${T.date} <= ${to}::date`;
    const sumWhere = (cond: SQL, expr: SQL = delta) =>
      sql<string>`coalesce(sum(${expr}) filter (where ${cond}), 0)::bigint`;
    return ctx.db
      .select({
        accountId: A.id,
        total: sumWhere(
          sql`${sinceOpening} and (${to}::date is null or ${T.date} <= ${to}::date)`,
        ),
        before: sumWhere(sql`${sinceOpening} and ${T.date} < ${from}::date`),
        during: sumWhere(sql`${sinceOpening} and ${inRange}`),
        inDuring: sumWhere(
          sql`${sinceOpening} and ${inRange} and ${delta} > 0`,
        ),
        outDuring: sumWhere(
          sql`${sinceOpening} and ${inRange} and ${delta} < 0`,
          sql`-${delta}`,
        ),
        preOpening: sumWhere(sql`${T.date} < ${A.openingDate} and ${inRange}`),
        count: count(T.id),
      })
      .from(A)
      .innerJoin(T, and(eq(T.budgetId, A.budgetId), eq(column, A.id)))
      .where(eq(A.budgetId, ctx.budgetId))
      .groupBy(A.id);
  };
  const [src, dst] = await Promise.all([
    side(T.accountId, sourceLegDelta),
    side(T.toAccountId, sql`${T.amountCents}`),
  ]);
  const out = new Map<string, LegTotals>();
  for (const r of [...src, ...dst]) {
    const acc = out.get(r.accountId) ?? zero();
    acc.total += Number(r.total);
    acc.before += Number(r.before);
    acc.during += Number(r.during);
    acc.inDuring += Number(r.inDuring);
    acc.outDuring += Number(r.outDuring);
    acc.preOpening += Number(r.preOpening);
    acc.count += Number(r.count);
    out.set(r.accountId, acc);
  }
  return out;
}

export async function loadAccountRows(
  ctx: BudgetContext,
): Promise<AccountRow[]> {
  return ctx.db
    .select()
    .from(A)
    .where(eq(A.budgetId, ctx.budgetId))
    .orderBy(desc(A.isDefault), asc(sql`lower(${A.name})`));
}

const toAccount = (r: AccountRow, legs: LegTotals | undefined): Account => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  openingBalanceCents: r.openingBalanceCents,
  openingDate: r.openingDate,
  isActive: r.isActive,
  isDefault: r.isDefault,
  balanceCents: r.openingBalanceCents + (legs?.total ?? 0),
  transactionCount: legs?.count ?? 0,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

async function loadAccount(
  ctx: BudgetContext,
  accountId: string,
): Promise<AccountRow> {
  const [row] = await ctx.db
    .select()
    .from(A)
    .where(and(eq(A.id, accountId), eq(A.budgetId, ctx.budgetId)));
  if (!row) throw notFound("Account");
  return row;
}

async function oneAccount(ctx: BudgetContext, accountId: string) {
  const row = await loadAccount(ctx, accountId);
  const legs = await legTotals(ctx);
  return toAccount(row, legs.get(row.id));
}

export function ledgerAccountService(db: Database) {
  return {
    async list(
      actor: Actor,
      budgetId: string,
      q: { asOf?: string | undefined } = {},
    ): Promise<Account[]> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      await defaultAccountId(ctx);
      const [rows, legs] = await Promise.all([
        loadAccountRows(ctx),
        legTotals(ctx, { to: q.asOf ?? null }),
      ]);
      return rows.map(r => toAccount(r, legs.get(r.id)));
    },

    async create(
      actor: Actor,
      budgetId: string,
      body: CreateAccountBody,
    ): Promise<Account> {
      await requireBudgetRole(db, actor, budgetId, "editor");
      try {
        return await db.transaction(async tx => {
          const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
          const [n] = await tx
            .select({ n: count() })
            .from(A)
            .where(eq(A.budgetId, ctx.budgetId));
          const existing = n?.n ?? 0;
          if (existing >= MAX_ACCOUNTS)
            throw conflict(
              `A budget can have at most ${MAX_ACCOUNTS} accounts`,
            );
          const makeDefault = body.isDefault === true || existing === 0;
          if (makeDefault)
            await tx
              .update(A)
              .set({ isDefault: false })
              .where(and(eq(A.budgetId, ctx.budgetId), eq(A.isDefault, true)));
          const [row] = await tx
            .insert(A)
            .values({
              budgetId: ctx.budgetId,
              name: body.name,
              kind: body.kind,
              openingBalanceCents: body.openingBalanceCents,
              openingDate: body.openingDate,
              isDefault: makeDefault,
            })
            .returning();
          if (!row) throw new Error("account insert returned no row");
          return toAccount(row, undefined);
        });
      } catch (e) {
        if (isUniqueViolation(e)) return duplicate("An account with that name");
        throw e;
      }
    },

    async update(
      actor: Actor,
      budgetId: string,
      accountId: string,
      body: UpdateAccountBody,
    ): Promise<Account> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      const row = await loadAccount(ctx, accountId);
      if (body.isActive === false && (row.isDefault || body.isDefault))
        throw conflict(
          "The default account cannot be deactivated; make another account the default first",
        );
      try {
        await db.transaction(async tx => {
          if (body.kind === "credit")
            await assertNotFundAccount(
              await requireBudgetRole(tx, actor, budgetId, "editor"),
              accountId,
            );
          if (body.isDefault && !row.isDefault) {
            if (!row.isActive && body.isActive !== true)
              throw conflict("An inactive account cannot be the default");
            await tx
              .update(A)
              .set({ isDefault: false })
              .where(and(eq(A.budgetId, ctx.budgetId), eq(A.isDefault, true)));
          }
          await tx
            .update(A)
            .set({
              ...(body.name !== undefined && { name: body.name }),
              ...(body.kind !== undefined && { kind: body.kind }),
              ...(body.openingBalanceCents !== undefined && {
                openingBalanceCents: body.openingBalanceCents,
              }),
              ...(body.openingDate !== undefined && {
                openingDate: body.openingDate,
              }),
              ...(body.isActive !== undefined && { isActive: body.isActive }),
              ...(body.isDefault && { isDefault: true }),
            })
            .where(and(eq(A.id, accountId), eq(A.budgetId, ctx.budgetId)));
        });
      } catch (e) {
        if (isUniqueViolation(e)) return duplicate("An account with that name");
        throw e;
      }
      return oneAccount(ctx, accountId);
    },

    /** Only an account with no transactions that is not the default. Bank links and staged rows are cleared. */
    async remove(
      actor: Actor,
      budgetId: string,
      accountId: string,
    ): Promise<void> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const row = await loadAccount(ctx, accountId);
      if (row.isDefault)
        throw conflict(
          "The default account cannot be deleted; make another account the default first",
        );
      const [used] = await ctx.db
        .select({ n: count() })
        .from(T)
        .where(
          and(
            eq(T.budgetId, ctx.budgetId),
            or(eq(T.accountId, accountId), eq(T.toAccountId, accountId)),
          ),
        );
      if ((used?.n ?? 0) > 0)
        throw conflict(
          "This account has transactions; move or delete them first, or deactivate the account",
        );
      await ctx.db
        .delete(A)
        .where(and(eq(A.id, accountId), eq(A.budgetId, ctx.budgetId)));
    },
  };
}
