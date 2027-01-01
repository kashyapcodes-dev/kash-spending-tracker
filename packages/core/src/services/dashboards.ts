import { randomUUID } from "node:crypto";
import { and, count, desc, eq, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import {
  MAX_DASHBOARDS,
  dashboardDocSchema,
  dashboardTemplates,
  getTemplate,
  type CreateDashboardBody,
  type Dashboard,
  type DashboardDoc,
  type ReplaceDashboardBody,
} from "@kash/contract";
import {
  requireBudgetRole,
  type Actor,
  type BudgetContext,
  type Executor,
} from "../authz";
import { conflict, notFound } from "../errors";
import { iso } from "./util";

type Row = typeof schema.dashboards.$inferSelect;

const toDashboard = (r: Row): Dashboard => ({
  id: r.id,
  name: r.name,
  isDefault: r.isDefault,
  // Parsed on the way out as well: a stored document from an older version still fills its defaults.
  doc: dashboardDocSchema.parse(r.doc),
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

/** A copy of a document with fresh widget ids, so two dashboards never share ids. */
const fresh = (doc: DashboardDoc): DashboardDoc => ({
  ...doc,
  widgets: doc.widgets.map(w => ({ ...w, id: randomUUID() })),
});

const mine = (ctx: BudgetContext) =>
  and(
    eq(schema.dashboards.budgetId, ctx.budgetId),
    eq(schema.dashboards.userId, ctx.actor.userId),
  );

async function load(ctx: BudgetContext, id: string): Promise<Row> {
  const [row] = await ctx.db
    .select()
    .from(schema.dashboards)
    .where(and(eq(schema.dashboards.id, id), mine(ctx)));
  // Someone else's dashboard in the same budget looks exactly like a missing one.
  if (!row) throw notFound("Dashboard");
  return row;
}

export function dashboardService(db: Database) {
  const classic = () => dashboardTemplates.find(t => t.id === "classic")!.doc;

  return {
    /** The caller's dashboards. The first call creates the default from `classic`, exactly once. */
    async list(actor: Actor, budgetId: string): Promise<Dashboard[]> {
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "viewer");
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`dashboards:${budgetId}:${actor.userId}`}))`,
        );
        let rows = await ctx.db
          .select()
          .from(schema.dashboards)
          .where(mine(ctx))
          .orderBy(schema.dashboards.createdAt);
        if (rows.length === 0) {
          const [created] = await ctx.db
            .insert(schema.dashboards)
            .values({
              budgetId,
              userId: actor.userId,
              name: "Dashboard",
              isDefault: true,
              doc: fresh(classic()),
            })
            .returning();
          rows = created ? [created] : [];
        }
        return rows.map(toDashboard);
      });
    },

    async create(
      actor: Actor,
      budgetId: string,
      body: CreateDashboardBody,
    ): Promise<Dashboard> {
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "viewer");
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`dashboards:${budgetId}:${actor.userId}`}))`,
        );
        const [n] = await ctx.db
          .select({ n: count() })
          .from(schema.dashboards)
          .where(mine(ctx));
        if ((n?.n ?? 0) >= MAX_DASHBOARDS)
          throw conflict(
            `You can have at most ${MAX_DASHBOARDS} dashboards per budget`,
          );
        const doc = body.templateId
          ? fresh(getTemplate(body.templateId)!.doc)
          : body.doc
            ? fresh(body.doc)
            : {
                version: 1 as const,
                dateRange: { preset: "this_month" as const },
                widgets: [],
              };
        const [row] = await ctx.db
          .insert(schema.dashboards)
          .values({
            budgetId,
            userId: actor.userId,
            name: body.name,
            isDefault: (n?.n ?? 0) === 0,
            doc,
          })
          .returning();
        if (!row) throw new Error("dashboard insert returned no row");
        return toDashboard(row);
      });
    },

    async get(actor: Actor, budgetId: string, id: string): Promise<Dashboard> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      return toDashboard(await load(ctx, id));
    },

    async replace(
      actor: Actor,
      budgetId: string,
      id: string,
      body: ReplaceDashboardBody,
    ): Promise<Dashboard> {
      return db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "viewer");
        const current = await load(ctx, id);
        // A copy older than the stored one means someone (another tab) saved in between.
        if (new Date(body.updatedAt).getTime() < current.updatedAt.getTime())
          throw conflict(
            "This dashboard changed elsewhere. Reload it and try again.",
          );
        const makeDefault = body.isDefault || current.isDefault; // the default cannot be unset directly
        if (makeDefault && !current.isDefault)
          await ctx.db
            .update(schema.dashboards)
            .set({ isDefault: false })
            .where(and(mine(ctx), ne(schema.dashboards.id, id)));
        const [row] = await ctx.db
          .update(schema.dashboards)
          .set({ name: body.name, doc: body.doc, isDefault: makeDefault })
          .where(and(eq(schema.dashboards.id, id), mine(ctx)))
          .returning();
        if (!row) throw notFound("Dashboard");
        return toDashboard(row);
      });
    },

    async remove(actor: Actor, budgetId: string, id: string): Promise<void> {
      await db.transaction(async tx => {
        const ctx = await requireBudgetRole(tx, actor, budgetId, "viewer");
        const current = await load(ctx, id);
        await ctx.db
          .delete(schema.dashboards)
          .where(and(eq(schema.dashboards.id, id), mine(ctx)));
        if (current.isDefault) {
          const [next] = await ctx.db
            .select({ id: schema.dashboards.id })
            .from(schema.dashboards)
            .where(mine(ctx))
            .orderBy(desc(schema.dashboards.updatedAt))
            .limit(1);
          if (next)
            await ctx.db
              .update(schema.dashboards)
              .set({ isDefault: true })
              .where(eq(schema.dashboards.id, next.id));
        }
      });
    },
  };
}

/** Called when a member leaves or is removed (M4): their personal dashboards go with them. */
export async function deleteDashboardsOf(
  db: Executor,
  budgetId: string,
  userId: string,
): Promise<void> {
  await db
    .delete(schema.dashboards)
    .where(
      and(
        eq(schema.dashboards.budgetId, budgetId),
        eq(schema.dashboards.userId, userId),
      ),
    );
}
