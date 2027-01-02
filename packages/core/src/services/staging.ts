import {
  and,
  desc,
  eq,
  gte,
  inArray,
  lte,
  sql,
  count,
  lt,
  or,
  isNotNull,
  isNull,
} from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import {
  MAX_CSV_BYTES,
  csvMappingSchema,
  type CsvMapping,
  type ImportPreset,
  type Staged,
  categoryKindOf,
  type AccountKind,
} from "@kash/contract";
import {
  requireBudgetRole,
  type Actor,
  type BudgetContext,
  type Executor,
} from "../authz";
import { addDays } from "../dates";
import {
  AppError,
  conflict,
  forbidden,
  notFound,
  validationFailed,
} from "../errors";
import {
  COMMUNITY_PRESETS,
  detectDelimiter,
  findLikelyDuplicate,
  mapCsv,
  matchPreset,
  parseCsv,
  suggestCategory,
  type KnownExpense,
} from "../import";
import { currencyExponent } from "../money";
import { iso, isUniqueViolation } from "./util";
import { DUPLICATE_WINDOW_DAYS } from "../import/duplicates";
import {
  assertAccountsInBudget,
  defaultAccountId,
  extendOpeningDates,
  loadAccountRows,
} from "./ledger-accounts";
import { assertCategoriesInBudget } from "./transactions";

const s = schema.stagedTransactions;
const KNOWN_EXPENSE_LIMIT = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StageItem {
  externalId?: string | null;
  type: "expense" | "income";
  name: string;
  amountCents: number;
  date: string;
  pendingAtBank?: boolean;
  raw?: unknown;
}

export interface StageInput {
  source: "csv" | "plaid" | "simplefin";
  label: string;
  createdBy: string | null;
  bankAccountId?: string | null;
  /** M10: the ledger account the rows land in. Null or absent: the default account. */
  accountId?: string | null;
  items: StageItem[];
}

export interface StageResult {
  batchId: string | null;
  staged: number;
  updated: number;
  duplicates: number;
  skippedExact: number;
}

/** Past rows of one direction, for suggesting categories of the matching kind (M10: income too). */
async function knownForSuggestions(ctx: BudgetContext) {
  const known = (type: "expense" | "income") =>
    ctx.db
      .select({
        name: schema.transactions.name,
        categoryId: schema.transactions.categoryId,
      })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.budgetId, ctx.budgetId),
          eq(schema.transactions.type, type),
        ),
      )
      .orderBy(desc(schema.transactions.date))
      .limit(KNOWN_EXPENSE_LIMIT);
  const [expense, income, cats] = await Promise.all([
    known("expense"),
    known("income"),
    ctx.db
      .select({ id: schema.categories.id, kind: schema.categories.kind })
      .from(schema.categories)
      .where(
        and(
          eq(schema.categories.budgetId, ctx.budgetId),
          eq(schema.categories.isActive, true),
        ),
      ),
  ]);
  const active = (kind: "expense" | "income") =>
    new Set(cats.filter(c => c.kind === kind).map(c => c.id));
  return {
    expense: { known: expense as KnownExpense[], active: active("expense") },
    income: { known: income as KnownExpense[], active: active("income") },
  };
}

const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) /
  86_400_000;

interface TransferCandidate {
  id: string;
  type: "expense" | "income";
  amountCents: number;
  date: string;
  accountId: string;
}

/**
 * A fund's money returns to checking, and checking pays the card (ADR-0019). Both moves can carry
 * the same amount within days, so pairing savings with the card would swallow both.
 */
const isSavingsToCard = (a?: AccountKind, b?: AccountKind) =>
  (a === "savings" && b === "credit") || (a === "credit" && b === "savings");

/**
 * M10: a likely other side of a transfer: the opposite direction, the same amount, a date within
 * the duplicate window, in another account. The closest date wins.
 */
function findTransferMatch<T extends TransferCandidate>(
  row: Omit<TransferCandidate, "id">,
  candidates: readonly T[],
): T | null {
  let best: { item: T; gap: number } | null = null;
  for (const c of candidates) {
    if (c.type === row.type || c.amountCents !== row.amountCents) continue;
    if (c.accountId === row.accountId) continue;
    const gap = daysApart(c.date, row.date);
    if (gap > DUPLICATE_WINDOW_DAYS) continue;
    if (!best || gap < best.gap) best = { item: c, gap };
  }
  return best?.item ?? null;
}

/**
 * Stage rows for review: exact duplicates (same source and external id already a transaction) are
 * skipped; rows already staged by external id are updated while pending and left alone otherwise;
 * likely duplicates are flagged; categories are suggested. Shared by CSV import and bank sync.
 */
export async function stageRows(
  ctx: BudgetContext,
  input: StageInput,
): Promise<StageResult> {
  const result: StageResult = {
    batchId: null,
    staged: 0,
    updated: 0,
    duplicates: 0,
    skippedExact: 0,
  };
  let items = input.items;
  if (items.length === 0) return result;

  // Exact: the same (source, external id) is already a transaction.
  const extIds = items.flatMap(i => (i.externalId ? [i.externalId] : []));
  if (extIds.length > 0) {
    const t = schema.transactions;
    const have = await ctx.db
      .select({ externalId: t.externalId })
      .from(t)
      .where(
        and(
          eq(t.budgetId, ctx.budgetId),
          eq(t.source, input.source),
          inArray(t.externalId, extIds),
        ),
      );
    const haveSet = new Set(have.map(h => h.externalId));
    const before = items.length;
    items = items.filter(i => !(i.externalId && haveSet.has(i.externalId)));
    result.skippedExact = before - items.length;

    // Already staged: refresh while pending, leave decided rows alone.
    const staged = await ctx.db
      .select({ id: s.id, externalId: s.externalId, status: s.status })
      .from(s)
      .where(
        and(
          eq(s.budgetId, ctx.budgetId),
          eq(s.source, input.source),
          inArray(s.externalId, extIds),
        ),
      );
    const byExt = new Map(staged.map(r => [r.externalId, r]));
    const fresh: StageItem[] = [];
    for (const it of items) {
      const prev = it.externalId ? byExt.get(it.externalId) : undefined;
      if (!prev) {
        fresh.push(it);
        continue;
      }
      if (prev.status === "pending") {
        await ctx.db
          .update(s)
          .set({
            type: it.type,
            name: it.name,
            amountCents: it.amountCents,
            date: it.date,
            pendingAtBank: it.pendingAtBank ?? false,
          })
          .where(and(eq(s.id, prev.id), eq(s.budgetId, ctx.budgetId)));
        result.updated++;
      }
    }
    items = fresh;
  }
  if (items.length === 0) return result;

  const dates = items.map(i => i.date).sort();
  const from = addDays(dates[0] as string, -3);
  const to = addDays(dates[dates.length - 1] as string, 3);
  const defaultId = await defaultAccountId(ctx);
  const accountId = input.accountId ?? defaultId;
  const T = schema.transactions;
  const [existing, pendingStaged, sug, pendingOther, transfers, accounts] =
    await Promise.all([
      ctx.db
        .select({
          id: schema.transactions.id,
          type: schema.transactions.type,
          name: schema.transactions.name,
          amountCents: schema.transactions.amountCents,
          date: schema.transactions.date,
        })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.budgetId, ctx.budgetId),
            gte(schema.transactions.date, from),
            lte(schema.transactions.date, to),
          ),
        ),
      ctx.db
        .select({
          id: s.id,
          type: s.type,
          name: s.name,
          amountCents: s.amountCents,
          date: s.date,
        })
        .from(s)
        .where(
          and(
            eq(s.budgetId, ctx.budgetId),
            eq(s.status, "pending"),
            sql`${s.source} <> ${input.source}`,
            gte(s.date, from),
            lte(s.date, to),
          ),
        ),
      knownForSuggestions(ctx),
      // M10: pending rows in other accounts, for transfer suggestions.
      ctx.db
        .select({
          id: s.id,
          type: s.type,
          amountCents: s.amountCents,
          date: s.date,
          accountId: s.accountId,
          transferPairId: s.transferPairId,
        })
        .from(s)
        .where(
          and(
            eq(s.budgetId, ctx.budgetId),
            eq(s.status, "pending"),
            gte(s.date, from),
            lte(s.date, to),
          ),
        ),
      // M10: transfers already recorded in or out of this account: the bank's leg is a duplicate.
      ctx.db
        .select({
          id: T.id,
          name: T.name,
          amountCents: T.amountCents,
          date: T.date,
          accountId: T.accountId,
          toAccountId: T.toAccountId,
        })
        .from(T)
        .where(
          and(
            eq(T.budgetId, ctx.budgetId),
            sql`${T.type}::text = 'transfer'`,
            or(eq(T.accountId, accountId), eq(T.toAccountId, accountId)),
            gte(T.date, from),
            lte(T.date, to),
          ),
        ),
      loadAccountRows(ctx),
    ]);
  const kinds = new Map(accounts.map(a => [a.id, a.kind]));
  const otherSides = pendingOther
    .map(r => ({ ...r, accountId: r.accountId ?? defaultId }))
    .filter(
      r =>
        r.accountId !== accountId &&
        r.transferPairId === null &&
        !isSavingsToCard(kinds.get(r.accountId), kinds.get(accountId)),
    );
  const claimed = new Set<string>();

  const [batch] = await ctx.db
    .insert(schema.importBatches)
    .values({
      budgetId: ctx.budgetId,
      source: input.source,
      label: input.label,
      createdBy: input.createdBy,
    })
    .returning({ id: schema.importBatches.id });
  if (!batch) throw new Error("batch insert returned no row");

  const rows = items.map(it => {
    // A transfer already recorded on this account's side is a duplicate of the bank's leg.
    const transferDupe = transfers.find(
      x =>
        x.amountCents === it.amountCents &&
        daysApart(x.date, it.date) <= DUPLICATE_WINDOW_DAYS &&
        (it.type === "expense"
          ? x.accountId === accountId
          : x.toAccountId === accountId),
    );
    const dupe = transferDupe ?? findLikelyDuplicate(it, existing);
    const stagedDupe = dupe ? null : findLikelyDuplicate(it, pendingStaged);
    const match = dupe
      ? null
      : findTransferMatch(
          { ...it, accountId },
          otherSides.filter(o => !claimed.has(o.id)),
        );
    if (match) claimed.add(match.id);
    const kindSug = it.type === "income" ? sug.income : sug.expense;
    return {
      budgetId: ctx.budgetId,
      batchId: batch.id,
      bankAccountId: input.bankAccountId ?? null,
      accountId: input.accountId ?? null,
      suggestedTransferAccountId: match?.accountId ?? null,
      transferPairId: match?.id ?? null,
      source: input.source,
      externalId: it.externalId ?? null,
      type: it.type,
      name: it.name,
      amountCents: it.amountCents,
      date: it.date,
      suggestedCategoryId: match
        ? null
        : suggestCategory(it.name, kindSug.known, kindSug.active),
      duplicateOf: dupe?.id ?? null,
      duplicateConfidence: dupe || stagedDupe ? ("likely" as const) : null,
      pendingAtBank: it.pendingAtBank ?? false,
      raw: stagedDupe
        ? {
            ...(it.raw as object | undefined),
            duplicateStagedId: stagedDupe.id,
          }
        : (it.raw ?? null),
    };
  });
  const inserted = await ctx.db
    .insert(s)
    .values(rows)
    .onConflictDoNothing()
    .returning({
      id: s.id,
      dup: s.duplicateConfidence,
      pair: s.transferPairId,
    });
  // Point the other side of each suggested transfer back at the new row.
  for (const r of inserted) {
    if (!r.pair) continue;
    await ctx.db
      .update(s)
      .set({ transferPairId: r.id, suggestedTransferAccountId: accountId })
      .where(
        and(
          eq(s.id, r.pair),
          eq(s.budgetId, ctx.budgetId),
          eq(s.status, "pending"),
        ),
      );
  }
  result.batchId = batch.id;
  result.staged = inserted.length;
  result.duplicates = inserted.filter(r => r.dup).length;
  if (inserted.length === 0)
    await ctx.db
      .delete(schema.importBatches)
      .where(eq(schema.importBatches.id, batch.id));
  return result;
}

type StagedRow = typeof s.$inferSelect;
const toStaged = (
  r: StagedRow,
  dup: { id: string; name: string; date: string; amountCents: number } | null,
): Staged => ({
  id: r.id,
  batchId: r.batchId,
  bankAccountId: r.bankAccountId,
  accountId: r.accountId,
  source: r.source,
  type: r.type,
  name: r.name,
  amountCents: r.amountCents,
  date: r.date,
  suggestedCategoryId: r.suggestedCategoryId,
  suggestedTransferAccountId: r.suggestedTransferAccountId,
  transferPairId: r.transferPairId,
  status: r.status,
  duplicateConfidence: r.duplicateConfidence,
  duplicateOf: dup,
  pendingAtBank: r.pendingAtBank,
  transactionId: r.transactionId,
});

export function stagingService(db: Database) {
  const presetRows = schema.importPresets;

  async function budgetPresets(ctx: BudgetContext): Promise<ImportPreset[]> {
    const rows = await ctx.db
      .select()
      .from(presetRows)
      .where(eq(presetRows.budgetId, ctx.budgetId))
      .orderBy(presetRows.name);
    return rows.flatMap(r => {
      const m = csvMappingSchema.safeParse(r.mapping);
      return m.success
        ? [
            {
              id: r.id,
              name: r.name,
              institution: null,
              builtIn: false,
              mapping: m.data,
            },
          ]
        : [];
    });
  }

  async function resolveMapping(
    ctx: BudgetContext,
    given: { mapping?: unknown; presetId?: string | undefined },
  ): Promise<CsvMapping> {
    if (given.presetId) {
      const builtIn = COMMUNITY_PRESETS.find(p => p.id === given.presetId);
      if (builtIn) return builtIn.mapping;
      if (!UUID.test(given.presetId)) throw notFound("Preset");
      const [row] = await ctx.db
        .select()
        .from(presetRows)
        .where(
          and(
            eq(presetRows.id, given.presetId),
            eq(presetRows.budgetId, ctx.budgetId),
          ),
        );
      if (!row) throw notFound("Preset");
      const m = csvMappingSchema.safeParse(row.mapping);
      if (!m.success) throw validationFailed("Saved preset is invalid");
      return m.data;
    }
    const m = csvMappingSchema.safeParse(given.mapping);
    if (!m.success) throw validationFailed("Invalid mapping", m.error.issues);
    return m.data;
  }

  const checkSize = (bytes: number) => {
    if (bytes > MAX_CSV_BYTES)
      throw new AppError("payload_too_large", "CSV is larger than 5 MB");
  };

  return {
    // ---- presets ----
    async listPresets(actor: Actor, budgetId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      return { items: [...(await budgetPresets(ctx)), ...COMMUNITY_PRESETS] };
    },
    async createPreset(
      actor: Actor,
      budgetId: string,
      body: { name: string; mapping: CsvMapping },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      const [row] = await ctx.db
        .insert(presetRows)
        .values({
          budgetId: ctx.budgetId,
          name: body.name,
          mapping: body.mapping,
        })
        .returning();
      if (!row) throw new Error("preset insert returned no row");
      return {
        id: row.id,
        name: row.name,
        institution: null,
        builtIn: false,
        mapping: body.mapping,
      } satisfies ImportPreset;
    },
    async updatePreset(
      actor: Actor,
      budgetId: string,
      presetId: string,
      body: { name?: string | undefined; mapping?: CsvMapping | undefined },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      if (COMMUNITY_PRESETS.some(p => p.id === presetId)) throw forbidden();
      if (!UUID.test(presetId)) throw notFound("Preset");
      const [row] = await ctx.db
        .update(presetRows)
        .set({
          ...(body.name !== undefined && { name: body.name }),
          ...(body.mapping !== undefined && { mapping: body.mapping }),
        })
        .where(
          and(
            eq(presetRows.id, presetId),
            eq(presetRows.budgetId, ctx.budgetId),
          ),
        )
        .returning();
      if (!row) throw notFound("Preset");
      return {
        id: row.id,
        name: row.name,
        institution: null,
        builtIn: false,
        mapping: csvMappingSchema.parse(row.mapping),
      } satisfies ImportPreset;
    },
    async deletePreset(actor: Actor, budgetId: string, presetId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      if (COMMUNITY_PRESETS.some(p => p.id === presetId)) throw forbidden();
      if (!UUID.test(presetId)) throw notFound("Preset");
      const rows = await ctx.db
        .delete(presetRows)
        .where(
          and(
            eq(presetRows.id, presetId),
            eq(presetRows.budgetId, ctx.budgetId),
          ),
        )
        .returning({ id: presetRows.id });
      if (rows.length === 0) throw notFound("Preset");
    },

    // ---- CSV ----
    async analyze(
      actor: Actor,
      budgetId: string,
      csv: { text: string; bytes: number },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      checkSize(csv.bytes);
      const delimiter = detectDelimiter(csv.text);
      const rows = parseCsv(csv.text, delimiter);
      if (rows.length === 0) throw validationFailed("The file is empty");
      const headers = rows[0] ?? [];
      const preset = matchPreset(headers, [
        ...(await budgetPresets(ctx)),
        ...COMMUNITY_PRESETS,
      ]);
      return {
        delimiter,
        headers,
        sample: rows.slice(1, 21),
        rowCount: Math.max(rows.length - 1, 0),
        preset,
      };
    },

    /** Map and stage a CSV as one batch. */
    async stage(
      actor: Actor,
      budgetId: string,
      csv: { text: string; bytes: number; label: string },
      given: {
        mapping?: unknown;
        presetId?: string | undefined;
        /** M10: the account the rows go into; the default account when absent. */
        accountId?: string | undefined;
      },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      checkSize(csv.bytes);
      if (given.accountId !== undefined && !UUID.test(given.accountId))
        throw validationFailed("accountId must be a UUID", [
          { path: ["accountId"], message: "Invalid UUID" },
        ]);
      await assertAccountsInBudget(
        ctx,
        ctx.db,
        [{ path: ["accountId"], accountId: given.accountId }],
        { requireActive: true },
      );
      const mapping = await resolveMapping(ctx, given);
      const mapped = mapCsv(
        csv.text,
        mapping,
        currencyExponent(ctx.budget.currency),
      );
      if (!mapped.ok)
        throw validationFailed(
          "The mapping does not fit this file",
          mapped.issues,
        );
      if (mapped.rows.length === 0)
        throw validationFailed("No rows could be parsed", mapped.issues);
      return db.transaction(async tx => {
        const tctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const r = await stageRows(tctx, {
          source: "csv",
          label: csv.label,
          createdBy: actor.userId,
          accountId: given.accountId ?? null,
          items: mapped.rows.map(row => ({
            type: row.type,
            name: row.name,
            amountCents: row.amountCents,
            date: row.date,
          })),
        });
        return {
          batchId: r.batchId as string,
          staged: r.staged,
          duplicates: r.duplicates,
          skippedExact: r.skippedExact,
          issues: mapped.issues,
        };
      });
    },

    // ---- review queue ----
    async list(
      actor: Actor,
      budgetId: string,
      q: {
        limit: number;
        cursor?: string | undefined;
        status?: "pending" | "accepted" | "dismissed" | undefined;
        batchId?: string | undefined;
        bankAccountId?: string | undefined;
        accountId?: string | undefined;
        duplicates?: "true" | "false" | undefined;
      },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      let cursor: { d: string; i: string } | undefined;
      if (q.cursor) {
        const [d, i] = Buffer.from(q.cursor, "base64url")
          .toString("utf8")
          .split("|");
        if (!d || !i) throw validationFailed("Invalid cursor");
        cursor = { d, i };
      }
      const rows = await ctx.db
        .select({
          row: s,
          dup: {
            id: schema.transactions.id,
            name: schema.transactions.name,
            date: schema.transactions.date,
            amountCents: schema.transactions.amountCents,
          },
        })
        .from(s)
        .leftJoin(
          schema.transactions,
          eq(schema.transactions.id, s.duplicateOf),
        )
        .where(
          and(
            eq(s.budgetId, ctx.budgetId),
            q.status ? eq(s.status, q.status) : undefined,
            q.batchId ? eq(s.batchId, q.batchId) : undefined,
            q.bankAccountId ? eq(s.bankAccountId, q.bankAccountId) : undefined,
            q.accountId ? eq(s.accountId, q.accountId) : undefined,
            q.duplicates === "true"
              ? isNotNull(s.duplicateConfidence)
              : undefined,
            q.duplicates === "false"
              ? isNull(s.duplicateConfidence)
              : undefined,
            cursor
              ? or(
                  lt(s.date, cursor.d),
                  and(eq(s.date, cursor.d), lt(s.id, cursor.i)),
                )
              : undefined,
          ),
        )
        .orderBy(desc(s.date), desc(s.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      const [pending] = await ctx.db
        .select({ n: count() })
        .from(s)
        .where(and(eq(s.budgetId, ctx.budgetId), eq(s.status, "pending")));
      return {
        items: page.map(r =>
          toStaged(
            r.row,
            r.dup?.id
              ? (r.dup as {
                  id: string;
                  name: string;
                  date: string;
                  amountCents: number;
                })
              : null,
          ),
        ),
        nextCursor:
          rows.length > q.limit && last
            ? Buffer.from(`${last.row.date}|${last.row.id}`).toString(
                "base64url",
              )
            : null,
        pendingCount: pending?.n ?? 0,
      };
    },

    async update(
      actor: Actor,
      budgetId: string,
      stagedId: string,
      body: {
        name?: string | undefined;
        type?: "expense" | "income" | undefined;
        date?: string | undefined;
        suggestedCategoryId?: string | null | undefined;
        accountId?: string | undefined;
      },
    ): Promise<Staged> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      const [row] = await ctx.db
        .select()
        .from(s)
        .where(and(eq(s.id, stagedId), eq(s.budgetId, ctx.budgetId)));
      if (!row) throw notFound("Staged transaction");
      if (row.status !== "pending")
        throw conflict("Only pending rows can be edited");
      const type = body.type ?? row.type;
      // A new direction drops a suggestion of the other kind unless one is given.
      const suggestedCategoryId =
        body.suggestedCategoryId !== undefined
          ? body.suggestedCategoryId
          : body.type !== undefined && body.type !== row.type
            ? null
            : undefined;
      await assertCategoriesInBudget(
        ctx,
        ctx.db,
        [{ index: 0, categoryId: suggestedCategoryId, type }],
        [],
      );
      await assertAccountsInBudget(
        ctx,
        ctx.db,
        [{ path: ["accountId"], accountId: body.accountId }],
        { requireActive: true },
      );
      const [updated] = await ctx.db
        .update(s)
        .set({
          ...(body.name !== undefined && { name: body.name }),
          ...(body.type !== undefined && { type: body.type }),
          ...(body.accountId !== undefined && {
            accountId: body.accountId,
            // The suggested transfer was for the old account.
            suggestedTransferAccountId: null,
            transferPairId: null,
          }),
          ...(body.date !== undefined && { date: body.date }),
          ...(suggestedCategoryId !== undefined && { suggestedCategoryId }),
        })
        .where(and(eq(s.id, stagedId), eq(s.budgetId, ctx.budgetId)))
        .returning();
      return toStaged(updated as StagedRow, null);
    },

    /**
     * All-or-nothing: every row must be this budget's, pending and posted, or nothing is created.
     * M10: rows land in their account (the default when none). With `transferAccountId` a row
     * becomes one transfer, and the pending row on the other side of it is dismissed. With
     * `asRefund` a money-in row becomes a refund of the expense category named with it.
     */
    async accept(
      actor: Actor,
      budgetId: string,
      items: {
        id: string;
        categoryId?: string | null | undefined;
        transferAccountId?: string | undefined;
        asRefund?: boolean | undefined;
      }[],
    ) {
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const ids = [...new Set(items.map(i => i.id))];
        const rows = await tx
          .select()
          .from(s)
          .where(and(eq(s.budgetId, ctx.budgetId), inArray(s.id, ids)))
          .for("update");
        if (rows.length !== ids.length) throw notFound("Staged transaction");
        for (const r of rows) {
          if (r.status !== "pending")
            throw conflict("Some rows were already decided");
          if (r.pendingAtBank)
            throw conflict(
              "A row is still pending at the bank and cannot be accepted yet",
            );
        }
        const byId = new Map(rows.map(r => [r.id, r]));
        const defaultId = await defaultAccountId(ctx, tx);
        const accepting = new Set(ids);
        const planned = items.map((it, index) => {
          const r = byId.get(it.id) as StagedRow;
          const own = r.accountId ?? defaultId;
          if (it.asRefund) {
            const refuse = (field: string, message: string) =>
              validationFailed(message, [
                { path: ["items", index, field], message },
              ]);
            if (r.type !== "income")
              throw refuse("asRefund", "Only money in can be a refund");
            if (it.transferAccountId)
              throw refuse("transferAccountId", "A refund is not a transfer");
            // A suggestion is for income, so the expense category has to be chosen.
            if (!it.categoryId)
              throw refuse("categoryId", "A refund needs an expense category");
          }
          if (it.transferAccountId) {
            if (it.categoryId)
              throw validationFailed("A transfer has no category", [
                {
                  path: ["items", index, "categoryId"],
                  message: "A transfer has no category",
                },
              ]);
            if (it.transferAccountId === own)
              throw validationFailed(
                "A transfer must go to a different account",
                [
                  {
                    path: ["items", index, "transferAccountId"],
                    message: "A transfer must go to a different account",
                  },
                ],
              );
            if (r.transferPairId && accepting.has(r.transferPairId))
              throw validationFailed(
                "Both sides of one transfer were accepted; accept one of them as the transfer",
                [
                  {
                    path: ["items", index, "transferAccountId"],
                    message: "The other side is in this request too",
                  },
                ],
              );
            // An expense row is money out of its account; an income row is money in.
            const [from, to] =
              r.type === "expense"
                ? [own, it.transferAccountId]
                : [it.transferAccountId, own];
            return {
              index,
              r,
              type: "transfer" as const,
              accountId: from,
              toAccountId: to,
              categoryId: null,
              explicitCategory: false,
            };
          }
          return {
            index,
            r,
            type: it.asRefund ? ("refund" as const) : r.type,
            accountId: own,
            toAccountId: null,
            categoryId:
              it.categoryId === undefined
                ? r.suggestedCategoryId
                : it.categoryId,
            explicitCategory: it.categoryId !== undefined,
          };
        });
        await assertAccountsInBudget(
          ctx,
          tx,
          planned.flatMap(p => [
            { path: ["items", p.index, "accountId"], accountId: p.accountId },
            {
              path: ["items", p.index, "transferAccountId"],
              accountId: p.toAccountId,
            },
          ]),
          { requireActive: true },
        );
        // An explicit category must exist and fit; a stale suggestion of the wrong kind is dropped.
        await assertCategoriesInBudget(
          ctx,
          tx,
          planned
            .filter(p => p.explicitCategory)
            .map(p => ({
              index: p.index,
              categoryId: p.categoryId,
              type: p.type,
            })),
        );
        const suggested = planned.filter(
          p => !p.explicitCategory && p.categoryId,
        );
        if (suggested.length > 0) {
          const kinds = new Map(
            (
              await tx
                .select({
                  id: schema.categories.id,
                  kind: schema.categories.kind,
                })
                .from(schema.categories)
                .where(
                  and(
                    eq(schema.categories.budgetId, ctx.budgetId),
                    inArray(
                      schema.categories.id,
                      suggested.map(p => p.categoryId as string),
                    ),
                  ),
                )
            ).map(c => [c.id, c.kind]),
          );
          for (const p of suggested)
            if (kinds.get(p.categoryId as string) !== categoryKindOf(p.type))
              p.categoryId = null;
        }
        const transactionIds: string[] = [];
        try {
          for (const p of planned) {
            const r = p.r;
            const [t] = await tx
              .insert(schema.transactions)
              .values({
                budgetId: ctx.budgetId,
                type: p.type,
                name: r.name,
                amountCents: r.amountCents,
                date: r.date,
                categoryId: p.categoryId,
                accountId: p.accountId,
                toAccountId: p.toAccountId,
                createdBy: actor.userId,
                source: r.source,
                externalId: r.externalId,
                bankAccountId: r.bankAccountId,
              })
              .returning({ id: schema.transactions.id });
            if (!t) throw new Error("transaction insert returned no row");
            transactionIds.push(t.id);
            await tx
              .update(s)
              .set({ status: "accepted", transactionId: t.id })
              .where(and(eq(s.id, r.id), eq(s.budgetId, ctx.budgetId)));
            // The other side of this transfer is now recorded: dismiss its pending row.
            if (p.type === "transfer" && r.transferPairId)
              await tx
                .update(s)
                .set({ status: "dismissed", duplicateOf: t.id })
                .where(
                  and(
                    eq(s.id, r.transferPairId),
                    eq(s.budgetId, ctx.budgetId),
                    eq(s.status, "pending"),
                  ),
                );
          }
        } catch (e) {
          if (isUniqueViolation(e))
            throw conflict("A matching transaction already exists");
          throw e;
        }
        await extendOpeningDates(
          ctx,
          tx,
          planned.map(p => ({
            accountId: p.accountId,
            toAccountId: p.toAccountId,
            date: p.r.date,
          })),
        );
        return { accepted: transactionIds.length, transactionIds };
      });
    },

    async dismiss(actor: Actor, budgetId: string, ids: string[]) {
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const unique = [...new Set(ids)];
        const found = await tx
          .select({ id: s.id })
          .from(s)
          .where(and(eq(s.budgetId, ctx.budgetId), inArray(s.id, unique)));
        if (found.length !== unique.length)
          throw notFound("Staged transaction");
        const done = await tx
          .update(s)
          .set({ status: "dismissed" })
          .where(
            and(
              eq(s.budgetId, ctx.budgetId),
              inArray(s.id, unique),
              eq(s.status, "pending"),
            ),
          )
          .returning({ id: s.id });
        return { dismissed: done.length };
      });
    },

    async listBatches(actor: Actor, budgetId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      const b = schema.importBatches;
      const batches = await ctx.db
        .select()
        .from(b)
        .where(eq(b.budgetId, ctx.budgetId))
        .orderBy(desc(b.createdAt));
      const counts = await ctx.db
        .select({ batchId: s.batchId, status: s.status, n: count() })
        .from(s)
        .where(eq(s.budgetId, ctx.budgetId))
        .groupBy(s.batchId, s.status);
      return {
        items: batches.map(x => {
          const c = { pending: 0, accepted: 0, dismissed: 0 };
          for (const r of counts) if (r.batchId === x.id) c[r.status] = r.n;
          return {
            id: x.id,
            source: x.source,
            label: x.label,
            createdAt: iso(x.createdAt),
            counts: c,
          };
        }),
      };
    },

    /** Discards pending rows. Accepted transactions stay; the batch stays while accepted rows remain. */
    async discardBatch(actor: Actor, budgetId: string, batchId: string) {
      await db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
        const b = schema.importBatches;
        const [batch] = await tx
          .select({ id: b.id })
          .from(b)
          .where(and(eq(b.id, batchId), eq(b.budgetId, ctx.budgetId)));
        if (!batch) throw notFound("Batch");
        await tx
          .delete(s)
          .where(
            and(
              eq(s.batchId, batchId),
              eq(s.budgetId, ctx.budgetId),
              eq(s.status, "pending"),
            ),
          );
        const [left] = await tx
          .select({ n: count() })
          .from(s)
          .where(eq(s.batchId, batchId));
        if ((left?.n ?? 0) === 0)
          await tx
            .delete(b)
            .where(and(eq(b.id, batchId), eq(b.budgetId, ctx.budgetId)));
      });
    },
  };
}
export type { Executor };
