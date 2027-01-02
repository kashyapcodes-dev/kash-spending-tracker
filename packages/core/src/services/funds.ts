/**
 * The link between an expense category and the account that pays for it (ADR-0019). Only the link
 * is stored. Both the link and an account's kind are changed under a lock on the account row, so a
 * credit account can never end up funding a category.
 */
import { and, eq, ne } from "drizzle-orm";
import { schema } from "@kash/db";
import type { UpdateCategoryBody } from "@kash/contract";
import type { BudgetContext } from "../authz";
import { conflict, validationFailed } from "../errors";

const A = schema.accounts;
const F = schema.categoryFunds;

const refused = (path: string[], message: string) =>
  validationFailed(message, [{ path, message }]);

/** Lock one account of the budget for the rest of the transaction; undefined if it has none. */
async function lockAccount(ctx: BudgetContext, accountId: string) {
  const [row] = await ctx.db
    .select()
    .from(A)
    .where(and(eq(A.id, accountId), eq(A.budgetId, ctx.budgetId)))
    .for("update");
  return row;
}

/**
 * Link `category` to a fund account, replacing any link it has, or unlink it with `null`.
 * `ctx.db` must be a transaction.
 */
export async function setCategoryFund(
  ctx: BudgetContext,
  category: { id: string; kind: "income" | "expense" },
  fund: NonNullable<UpdateCategoryBody["fund"]> | null,
): Promise<void> {
  const ofCategory = and(
    eq(F.budgetId, ctx.budgetId),
    eq(F.categoryId, category.id),
  );
  if (!fund) {
    await ctx.db.delete(F).where(ofCategory);
    return;
  }
  if (category.kind !== "expense")
    throw refused(["fund"], "Only an expense category can have a fund");
  const account = await lockAccount(ctx, fund.accountId);
  const path = ["fund", "accountId"];
  if (!account) throw refused(path, "Unknown account for this budget");
  if (account.kind === "credit")
    throw refused(path, "A credit account cannot be a fund");
  if (!account.isActive) {
    // An existing link survives deactivation, so its start date can still be corrected.
    const [link] = await ctx.db.select().from(F).where(ofCategory);
    if (link?.accountId !== account.id)
      throw refused(path, "Account is inactive");
  }
  const [taken] = await ctx.db
    .select({ categoryId: F.categoryId })
    .from(F)
    .where(
      and(
        eq(F.budgetId, ctx.budgetId),
        eq(F.accountId, account.id),
        ne(F.categoryId, category.id),
      ),
    );
  if (taken) throw conflict("That account already funds another category");
  const link = {
    accountId: account.id,
    startDate: fund.startDate ?? account.openingDate,
  };
  await ctx.db
    .insert(F)
    .values({ budgetId: ctx.budgetId, categoryId: category.id, ...link })
    .onConflictDoUpdate({ target: F.categoryId, set: link });
}

/** Refuse to turn a fund account into a credit account. `ctx.db` must be a transaction. */
export async function assertNotFundAccount(
  ctx: BudgetContext,
  accountId: string,
): Promise<void> {
  await lockAccount(ctx, accountId);
  const [link] = await ctx.db
    .select({ categoryId: F.categoryId })
    .from(F)
    .where(and(eq(F.budgetId, ctx.budgetId), eq(F.accountId, accountId)));
  if (link)
    throw conflict(
      "This account funds a category; unlink it before making it a credit account",
    );
}
