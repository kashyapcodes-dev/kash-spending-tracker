import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type { Target } from "@kash/contract";
import { requireBudgetRole, type Actor, type BudgetContext } from "../authz";
import { notFound } from "../errors";
import { iso } from "./util";

const toTarget = (r: {
  categoryId: string;
  amountCents: number;
  updatedAt: Date;
}): Target => ({
  categoryId: r.categoryId,
  amountCents: r.amountCents,
  updatedAt: iso(r.updatedAt),
});

/** The category must belong to this budget; another budget's id is `not_found`. */
async function requireCategory(ctx: BudgetContext, categoryId: string) {
  const [row] = await ctx.db
    .select({ id: schema.categories.id })
    .from(schema.categories)
    .where(
      and(
        eq(schema.categories.id, categoryId),
        eq(schema.categories.budgetId, ctx.budgetId),
      ),
    );
  if (!row) throw notFound("Category");
}

export function targetService(db: Database) {
  return {
    async list(actor: Actor, budgetId: string): Promise<Target[]> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      const rows = await ctx.db
        .select()
        .from(schema.categoryTargets)
        .where(eq(schema.categoryTargets.budgetId, ctx.budgetId));
      return rows.map(toTarget);
    },

    async set(
      actor: Actor,
      budgetId: string,
      categoryId: string,
      amountCents: number,
    ): Promise<Target> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      await requireCategory(ctx, categoryId);
      const [row] = await ctx.db
        .insert(schema.categoryTargets)
        .values({ budgetId, categoryId, amountCents })
        .onConflictDoUpdate({
          target: [
            schema.categoryTargets.budgetId,
            schema.categoryTargets.categoryId,
            schema.categoryTargets.period,
          ],
          set: { amountCents, updatedAt: new Date() },
        })
        .returning();
      if (!row) throw new Error("target upsert returned no row");
      return toTarget(row);
    },

    async remove(
      actor: Actor,
      budgetId: string,
      categoryId: string,
    ): Promise<void> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      await requireCategory(ctx, categoryId);
      await ctx.db
        .delete(schema.categoryTargets)
        .where(
          and(
            eq(schema.categoryTargets.budgetId, budgetId),
            eq(schema.categoryTargets.categoryId, categoryId),
          ),
        );
    },
  };
}
