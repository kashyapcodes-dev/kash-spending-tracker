/**
 * Budget authorization. This is the only way to reach budget data.
 *
 * `requireBudgetRole` is the sole producer of a `BudgetContext`, and every data-access
 * helper in `services/` takes a `BudgetContext`, so a service cannot touch a budget's
 * rows without having passed the membership and role check first.
 */
import { and, eq } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type { Role } from "@kash/contract";
import { forbidden, notFound } from "../errors";

export interface Actor {
  userId: string;
}

/** Anything that can run queries: the database or a transaction on it. */
export type Executor = Pick<
  Database,
  "select" | "insert" | "update" | "delete"
>;

export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

declare const contextBrand: unique symbol;

export interface BudgetContext {
  readonly [contextBrand]: true;
  readonly db: Executor;
  readonly actor: Actor;
  readonly budgetId: string;
  readonly role: Role;
  readonly budget: typeof schema.budgets.$inferSelect;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Load the caller's membership of `budgetId`.
 * - not a member, or no such budget: `not_found` (existence is not revealed)
 * - member with a lower role than `minimum`: `forbidden`
 */
export async function requireBudgetRole(
  db: Executor,
  actor: Actor,
  budgetId: string,
  minimum: Role,
): Promise<BudgetContext> {
  if (!UUID.test(budgetId)) throw notFound("Budget");
  const [row] = await db
    .select({ role: schema.budgetMembers.role, budget: schema.budgets })
    .from(schema.budgetMembers)
    .innerJoin(
      schema.budgets,
      eq(schema.budgets.id, schema.budgetMembers.budgetId),
    )
    .where(
      and(
        eq(schema.budgetMembers.budgetId, budgetId),
        eq(schema.budgetMembers.userId, actor.userId),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Budget");
  if (!roleAtLeast(row.role, minimum)) throw forbidden();
  return {
    db,
    actor,
    budgetId,
    role: row.role,
    budget: row.budget,
  } as BudgetContext;
}

/**
 * A context for background jobs (ADR-0004): the system acting inside one budget, never a user.
 * Only job code may call this; request handlers get contexts from `requireBudgetRole`.
 */
export async function systemBudgetContext(
  db: Executor,
  budgetId: string,
): Promise<BudgetContext> {
  const [budget] = await db
    .select()
    .from(schema.budgets)
    .where(eq(schema.budgets.id, budgetId))
    .limit(1);
  if (!budget) throw notFound("Budget");
  return {
    db,
    actor: { userId: "system" },
    budgetId,
    role: "owner",
    budget,
  } as BudgetContext;
}
