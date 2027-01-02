import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type { Category, UpdateCategoryBody } from "@kash/contract";
import { requireBudgetRole, type BudgetContext, type Actor } from "../authz";
import { notFound } from "../errors";
import { setCategoryFund } from "./funds";
import { duplicate, iso, isUniqueViolation } from "./util";

const categoryColumns = {
  id: schema.categories.id,
  name: schema.categories.name,
  kind: schema.categories.kind,
  isActive: schema.categories.isActive,
  createdAt: schema.categories.createdAt,
  updatedAt: schema.categories.updatedAt,
  transactionCount: sql<number>`count(${schema.transactions.id})::int`,
  fundAccountId: schema.categoryFunds.accountId,
  fundStartDate: schema.categoryFunds.startDate,
};

const toCategory = ({
  fundAccountId,
  fundStartDate,
  ...r
}: {
  id: string;
  name: string;
  kind: "income" | "expense";
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  transactionCount: number;
  fundAccountId: string | null;
  fundStartDate: string | null;
}): Category => ({
  ...r,
  fund:
    fundAccountId && fundStartDate
      ? { accountId: fundAccountId, startDate: fundStartDate }
      : null,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

/** Load a category scoped to the budget in `ctx`. Another budget's id is `not_found`. */
async function loadCategory(
  ctx: BudgetContext,
  categoryId: string,
): Promise<Category> {
  const [row] = await ctx.db
    .select(categoryColumns)
    .from(schema.categories)
    .leftJoin(
      schema.transactions,
      eq(schema.transactions.categoryId, schema.categories.id),
    )
    .leftJoin(
      schema.categoryFunds,
      eq(schema.categoryFunds.categoryId, schema.categories.id),
    )
    .where(
      and(
        eq(schema.categories.id, categoryId),
        eq(schema.categories.budgetId, ctx.budgetId),
      ),
    )
    .groupBy(schema.categories.id, schema.categoryFunds.categoryId);
  if (!row) throw notFound("Category");
  return toCategory(row);
}

export function categoryService(db: Database) {
  return {
    async list(
      actor: Actor,
      budgetId: string,
      query: {
        active?: "true" | "false" | undefined;
        kind?: "income" | "expense" | undefined;
      },
    ): Promise<Category[]> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      const rows = await ctx.db
        .select(categoryColumns)
        .from(schema.categories)
        .leftJoin(
          schema.transactions,
          eq(schema.transactions.categoryId, schema.categories.id),
        )
        .leftJoin(
          schema.categoryFunds,
          eq(schema.categoryFunds.categoryId, schema.categories.id),
        )
        .where(
          and(
            eq(schema.categories.budgetId, ctx.budgetId),
            query.active === undefined
              ? undefined
              : eq(schema.categories.isActive, query.active === "true"),
            query.kind === undefined
              ? undefined
              : eq(schema.categories.kind, query.kind),
          ),
        )
        .groupBy(schema.categories.id, schema.categoryFunds.categoryId)
        .orderBy(schema.categories.kind, sql`lower(${schema.categories.name})`);
      return rows.map(toCategory);
    },

    async create(
      actor: Actor,
      budgetId: string,
      body: { name: string; kind: "income" | "expense" },
    ): Promise<Category> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      try {
        const [row] = await ctx.db
          .insert(schema.categories)
          .values({ budgetId: ctx.budgetId, name: body.name, kind: body.kind })
          .returning();
        if (!row) throw new Error("category insert returned no row");
        return loadCategory(ctx, row.id);
      } catch (e) {
        if (isUniqueViolation(e)) return duplicate("A category with that name");
        throw e;
      }
    },

    /** All or nothing: a refused fund link also leaves the name and active flag unchanged. */
    async update(
      actor: Actor,
      budgetId: string,
      categoryId: string,
      body: UpdateCategoryBody,
    ): Promise<Category> {
      await requireBudgetRole(db, actor, budgetId, "editor");
      try {
        return await db.transaction(async tx => {
          const ctx = await requireBudgetRole(tx, actor, budgetId, "editor");
          const category = await loadCategory(ctx, categoryId);
          if (body.name !== undefined || body.isActive !== undefined)
            await tx
              .update(schema.categories)
              .set({
                ...(body.name !== undefined && { name: body.name }),
                ...(body.isActive !== undefined && {
                  isActive: body.isActive,
                }),
              })
              .where(
                and(
                  eq(schema.categories.id, categoryId),
                  eq(schema.categories.budgetId, ctx.budgetId),
                ),
              );
          if (body.fund !== undefined)
            await setCategoryFund(ctx, category, body.fund);
          return loadCategory(ctx, categoryId);
        });
      } catch (e) {
        if (isUniqueViolation(e)) return duplicate("A category with that name");
        throw e;
      }
    },

    /** Transactions in the category become uncategorised (`on delete set null`). */
    async remove(
      actor: Actor,
      budgetId: string,
      categoryId: string,
    ): Promise<void> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      await loadCategory(ctx, categoryId);
      await ctx.db
        .delete(schema.categories)
        .where(
          and(
            eq(schema.categories.id, categoryId),
            eq(schema.categories.budgetId, ctx.budgetId),
          ),
        );
    },
  };
}
