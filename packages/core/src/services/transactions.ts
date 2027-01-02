import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import {
  categoryKindOf,
  transactionShapeIssues,
  type ListTransactionsQuery,
  type NewTransaction,
  type Transaction,
  type TransactionType,
  type UpdateTransactionBody,
} from "@kash/contract";
import {
  requireBudgetRole,
  type Actor,
  type BudgetContext,
  type Executor,
} from "../authz";
import { notFound, validationFailed } from "../errors";
import { iso } from "./util";
import {
  assertAccountsInBudget,
  defaultAccountId,
  extendOpeningDates,
} from "./ledger-accounts";

const t = schema.transactions;

const columns = {
  id: t.id,
  type: t.type,
  name: t.name,
  amountCents: t.amountCents,
  date: t.date,
  categoryId: t.categoryId,
  accountId: t.accountId,
  toAccountId: t.toAccountId,
  notes: t.notes,
  source: t.source,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
};

type Row = {
  id: string;
  type: TransactionType;
  name: string;
  amountCents: number;
  date: string;
  categoryId: string | null;
  accountId: string;
  toAccountId: string | null;
  notes: string | null;
  source: "manual" | "csv" | "plaid" | "simplefin";
  createdAt: Date;
  updatedAt: Date;
};

const toTransaction = (r: Row): Transaction => ({
  ...r,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

/**
 * Every referenced category must belong to the budget in `ctx` (else `validation_failed`, 422), and
 * its kind must match the transaction type (M10-U-6, `categoryKindOf`): income rows take income
 * categories, expense and refund rows expense categories. Transfers have no category (checked by
 * the shape rules).
 */
export async function assertCategoriesInBudget(
  ctx: BudgetContext,
  executor: Executor,
  refs: readonly {
    index: number;
    categoryId: string | null | undefined;
    type?: TransactionType | undefined;
  }[],
  prefix: (string | number)[] = ["items"],
): Promise<void> {
  const ids = [
    ...new Set(refs.flatMap(r => (r.categoryId ? [r.categoryId] : []))),
  ];
  if (ids.length === 0) return;
  const found = await executor
    .select({ id: schema.categories.id, kind: schema.categories.kind })
    .from(schema.categories)
    .where(
      and(
        eq(schema.categories.budgetId, ctx.budgetId),
        inArray(schema.categories.id, ids),
      ),
    );
  const kinds = new Map(found.map(f => [f.id, f.kind]));
  const bad = refs.filter(r => r.categoryId && !kinds.has(r.categoryId));
  if (bad.length > 0) {
    throw validationFailed(
      "categoryId does not belong to this budget",
      bad.map(b => ({
        path: [...prefix, b.index, "categoryId"],
        message: "Unknown category for this budget",
      })),
    );
  }
  const wrongKind = refs.filter(r => {
    const kind = r.type && categoryKindOf(r.type);
    return r.categoryId && kind && kinds.get(r.categoryId) !== kind;
  });
  if (wrongKind.length > 0)
    throw validationFailed(
      "The category's kind does not match the transaction type",
      wrongKind.map(b => ({
        path: [...prefix, b.index, "categoryId"],
        message: `Use ${b.type === "income" ? "an income" : "an expense"} category`,
      })),
    );
}

function assertShape(
  index: number | null,
  t: Parameters<typeof transactionShapeIssues>[0],
): void {
  const issues = transactionShapeIssues(t);
  if (issues.length > 0)
    throw validationFailed(
      issues[0]?.message ?? "Invalid transaction",
      issues.map(i => ({
        path: index === null ? i.path : ["items", index, ...i.path],
        message: i.message,
      })),
    );
}

/**
 * A refund says which spending it takes back, so one that is entered or re-categorised needs a
 * category (ADR-0019). Only deleting the category leaves a refund without one.
 */
function assertRefundCategory(
  index: number | null,
  type: TransactionType,
  categoryId: string | null,
): void {
  if (type !== "refund" || categoryId) return;
  const message = "A refund needs an expense category";
  throw validationFailed(message, [
    {
      path: index === null ? ["categoryId"] : ["items", index, "categoryId"],
      message,
    },
  ]);
}

/** Load a transaction scoped to the budget in `ctx`. Another budget's id is `not_found`. */
async function loadTransaction(
  ctx: BudgetContext,
  transactionId: string,
): Promise<Transaction> {
  const [row] = await ctx.db
    .select(columns)
    .from(t)
    .where(and(eq(t.id, transactionId), eq(t.budgetId, ctx.budgetId)));
  if (!row) throw notFound("Transaction");
  return toTransaction(row);
}

interface Cursor {
  d: string;
  c: string;
  i: string;
}
const encodeCursor = (c: Cursor) =>
  Buffer.from(JSON.stringify(c)).toString("base64url");
function decodeCursor(raw: string): Cursor {
  try {
    const c = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Partial<Cursor>;
    if (
      typeof c.d === "string" &&
      typeof c.c === "string" &&
      typeof c.i === "string"
    )
      return c as Cursor;
  } catch {
    /* fall through */
  }
  throw validationFailed("Invalid cursor", [
    { path: ["cursor"], message: "Invalid cursor" },
  ]);
}

export function transactionService(db: Database) {
  return {
    async list(actor: Actor, budgetId: string, q: ListTransactionsQuery) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      const conds: (SQL | undefined)[] = [eq(t.budgetId, ctx.budgetId)];
      // "expense" means the expense side: purchases and the refunds that take them back.
      if (q.type === "expense")
        conds.push(inArray(t.type, ["expense", "refund"]));
      else if (q.type) conds.push(eq(t.type, q.type));
      if (q.from) conds.push(sql`${t.date} >= ${q.from}`);
      if (q.to) conds.push(sql`${t.date} <= ${q.to}`);
      if (q.categoryId === "none") conds.push(isNull(t.categoryId));
      else if (q.categoryId) conds.push(eq(t.categoryId, q.categoryId));
      if (q.accountId)
        conds.push(
          or(eq(t.accountId, q.accountId), eq(t.toAccountId, q.accountId)),
        );
      if (q.q) conds.push(ilike(t.name, `%${q.q.replace(/[\\%_]/g, "\\$&")}%`));
      if (q.cursor) {
        const c = decodeCursor(q.cursor);
        conds.push(
          sql`(${t.date}, ${t.createdAt}, ${t.id}) < (${c.d}::date, ${c.c}::timestamptz, ${c.i}::uuid)`,
        );
      }
      // created_at is read back as text so microseconds survive the cursor round trip.
      const rows = await ctx.db
        .select({ ...columns, createdAtRaw: sql<string>`${t.createdAt}::text` })
        .from(t)
        .where(and(...conds))
        .orderBy(desc(t.date), desc(t.createdAt), desc(t.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      const nextCursor =
        rows.length > q.limit && last
          ? encodeCursor({ d: last.date, c: last.createdAtRaw, i: last.id })
          : null;
      return { items: page.map(toTransaction), nextCursor };
    },

    /** All-or-nothing: one database transaction. */
    async createMany(
      actor: Actor,
      budgetId: string,
      items: readonly NewTransaction[],
    ): Promise<Transaction[]> {
      await requireBudgetRole(db, actor, budgetId, "editor");
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const fallback = items.some(it => !it.accountId)
          ? await defaultAccountId(ctx, tx)
          : null;
        const resolved = items.map(it => ({
          ...it,
          accountId: it.accountId ?? (fallback as string),
          toAccountId: it.toAccountId ?? null,
          categoryId: it.categoryId ?? null,
        }));
        resolved.forEach((it, index) => {
          assertShape(index, it);
          assertRefundCategory(index, it.type, it.categoryId);
        });
        await assertAccountsInBudget(
          ctx,
          tx,
          resolved.flatMap((it, index) => [
            { path: ["items", index, "accountId"], accountId: it.accountId },
            {
              path: ["items", index, "toAccountId"],
              accountId: it.toAccountId,
            },
          ]),
          { requireActive: true },
        );
        await assertCategoriesInBudget(
          ctx,
          tx,
          resolved.map((it, index) => ({
            index,
            categoryId: it.categoryId,
            type: it.type,
          })),
        );
        const rows = await tx
          .insert(t)
          .values(
            resolved.map(it => ({
              budgetId: ctx.budgetId,
              type: it.type,
              name: it.name,
              amountCents: it.amountCents,
              date: it.date,
              categoryId: it.categoryId,
              accountId: it.accountId,
              toAccountId: it.toAccountId,
              notes: it.notes ?? null,
              createdBy: actor.userId,
            })),
          )
          .returning(columns);
        await extendOpeningDates(ctx, tx, resolved);
        return rows.map(toTransaction);
      });
    },

    async get(
      actor: Actor,
      budgetId: string,
      transactionId: string,
    ): Promise<Transaction> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      return loadTransaction(ctx, transactionId);
    },

    async update(
      actor: Actor,
      budgetId: string,
      transactionId: string,
      body: UpdateTransactionBody,
    ): Promise<Transaction> {
      await requireBudgetRole(db, actor, budgetId, "editor");
      await db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const cur = await loadTransaction(ctx, transactionId);
        const typeChanged = body.type !== undefined && body.type !== cur.type;
        const type = body.type ?? cur.type;
        // A new type clears what no longer fits, unless the body says otherwise.
        const categoryId =
          body.categoryId !== undefined
            ? body.categoryId
            : categoryKindOf(type) !== categoryKindOf(cur.type)
              ? null
              : cur.categoryId;
        const toAccountId =
          body.toAccountId !== undefined
            ? body.toAccountId
            : type === "transfer"
              ? cur.toAccountId
              : null;
        const accountId = body.accountId ?? cur.accountId;
        assertShape(null, { type, accountId, toAccountId, categoryId });
        if (typeChanged || categoryId !== cur.categoryId)
          assertRefundCategory(null, type, categoryId);
        await assertAccountsInBudget(
          ctx,
          tx,
          [
            ...(body.accountId !== undefined
              ? [{ path: ["accountId"], accountId }]
              : []),
            ...(toAccountId && toAccountId !== cur.toAccountId
              ? [{ path: ["toAccountId"], accountId: toAccountId }]
              : []),
          ],
          { requireActive: true },
        );
        await assertCategoriesInBudget(ctx, tx, [
          { index: 0, categoryId, type },
        ]);
        await tx
          .update(t)
          .set({
            type,
            categoryId,
            accountId,
            toAccountId,
            ...(body.name !== undefined && { name: body.name }),
            ...(body.amountCents !== undefined && {
              amountCents: body.amountCents,
            }),
            ...(body.date !== undefined && { date: body.date }),
            ...(body.notes !== undefined && { notes: body.notes }),
          })
          .where(and(eq(t.id, transactionId), eq(t.budgetId, ctx.budgetId)));
        await extendOpeningDates(ctx, tx, [
          { accountId, toAccountId, date: body.date ?? cur.date },
        ]);
      });
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      return loadTransaction(ctx, transactionId);
    },

    async remove(
      actor: Actor,
      budgetId: string,
      transactionId: string,
    ): Promise<void> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      await loadTransaction(ctx, transactionId);
      await ctx.db
        .delete(t)
        .where(and(eq(t.id, transactionId), eq(t.budgetId, ctx.budgetId)));
    },
  };
}
