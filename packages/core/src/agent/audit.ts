import { and, desc, eq, lt, or } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import { requireBudgetRole, type Actor, type Executor } from "../authz";
import { iso } from "../services/util";
import { validationFailed } from "../errors";

export interface AuditInput {
  budgetId: string;
  userId: string;
  origin: "chat" | "mcp";
  conversationId?: string | null;
  event:
    | "tool_call"
    | "proposal_created"
    | "proposal_approved"
    | "proposal_rejected"
    | "proposal_failed"
    | "proposal_expired";
  tool?: string;
  input?: unknown;
  outcome: "ok" | "denied" | "error";
  /** Row counts, proposal id, error code. Never full result data. */
  detail?: unknown;
}

/** The only writer of the audit log. There is no update or delete anywhere (M7-U-8). */
export async function writeAudit(db: Executor, e: AuditInput): Promise<void> {
  await db.insert(schema.agentAuditLog).values({
    budgetId: e.budgetId,
    userId: e.userId,
    origin: e.origin,
    conversationId: e.conversationId ?? null,
    event: e.event,
    tool: e.tool ?? null,
    input: e.input ?? null,
    outcome: e.outcome,
    detail: e.detail ?? null,
  });
}

export const encodeAuditCursor = (d: Date, id: string) =>
  Buffer.from(`${d.toISOString()}|${id}`).toString("base64url");
export function decodeAuditCursor(raw: string): { at: Date; id: string } {
  const [at, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const d = new Date(at ?? "");
  if (!id || Number.isNaN(d.getTime()))
    throw validationFailed("Invalid cursor", [
      { path: ["cursor"], message: "Invalid cursor" },
    ]);
  return { at: d, id };
}

export function auditService(db: Database) {
  const a = schema.agentAuditLog;
  return {
    async list(
      actor: Actor,
      budgetId: string,
      q: { limit: number; cursor?: string | undefined },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const cur = q.cursor ? decodeAuditCursor(q.cursor) : undefined;
      const rows = await ctx.db
        .select()
        .from(a)
        .where(
          and(
            eq(a.budgetId, ctx.budgetId),
            cur
              ? or(
                  lt(a.createdAt, cur.at),
                  and(eq(a.createdAt, cur.at), lt(a.id, cur.id)),
                )
              : undefined,
          ),
        )
        .orderBy(desc(a.createdAt), desc(a.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        items: page.map(r => ({
          id: r.id,
          userId: r.userId,
          origin: r.origin,
          conversationId: r.conversationId,
          event: r.event,
          tool: r.tool,
          input: r.input,
          outcome: r.outcome,
          detail: r.detail,
          createdAt: iso(r.createdAt),
        })),
        nextCursor:
          rows.length > q.limit && last
            ? encodeAuditCursor(last.createdAt, last.id)
            : null,
      };
    },
  };
}
