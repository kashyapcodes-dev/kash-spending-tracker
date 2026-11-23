import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type {
  AcceptInviteResponse,
  CreateInviteBody,
  Invite,
  InviteCreated,
  InvitePreview,
} from "@kash/contract";
import { requireBudgetRole, type Actor, type Executor } from "../authz";
import { conflict, forbidden, notFound } from "../errors";
import { iso, isUniqueViolation } from "./util";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_PENDING_INVITES = 20;

export interface InviteEmail {
  to: string;
  inviterName: string;
  budgetName: string;
  role: "editor" | "viewer";
  url: string;
}

export interface InviteDeps {
  /** Public base URL; the link is `${appUrl}/invite/${token}`. */
  appUrl: string;
  /** True when SMTP is set up, so the response can say whether an email went out. */
  emailConfigured: boolean;
  sendInvite: (email: InviteEmail) => Promise<void>;
}

export const defaultInviteDeps: InviteDeps = {
  appUrl: "http://localhost:3000",
  emailConfigured: false,
  sendInvite: async () => undefined,
};

export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const normalise = (email: string) => email.trim().toLowerCase();

/** `k***@example.com`: enough for the recipient to recognise it, not enough to harvest it. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}

const pending = (now: Date) =>
  and(
    isNull(schema.budgetInvites.acceptedAt),
    isNull(schema.budgetInvites.revokedAt),
    gt(schema.budgetInvites.expiresAt, now),
  );

/** True when `email` has an invite that could still be accepted (it lets them sign up when closed). */
export async function hasUsableInvite(
  db: Executor,
  email: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.budgetInvites.id })
    .from(schema.budgetInvites)
    .where(
      and(
        eq(schema.budgetInvites.email, normalise(email)),
        pending(new Date()),
      ),
    )
    .limit(1);
  return Boolean(row);
}

const toInvite = (r: {
  id: string;
  email: string;
  role: "editor" | "viewer";
  invitedByName: string;
  expiresAt: Date;
  createdAt: Date;
}): Invite => ({
  ...r,
  expiresAt: iso(r.expiresAt),
  createdAt: iso(r.createdAt),
});

const inviteColumns = {
  id: schema.budgetInvites.id,
  email: schema.budgetInvites.email,
  role: schema.budgetInvites.role,
  invitedByName: schema.user.name,
  expiresAt: schema.budgetInvites.expiresAt,
  createdAt: schema.budgetInvites.createdAt,
};

export function inviteService(db: Database, deps: InviteDeps) {
  const url = (token: string) =>
    `${deps.appUrl.replace(/\/$/, "")}/invite/${token}`;

  async function deliver(
    ctxBudgetName: string,
    invite: Invite,
    token: string,
  ): Promise<boolean> {
    if (!deps.emailConfigured) {
      // Still call the hook so the link reaches the server log and the test mail file.
      await deps
        .sendInvite({
          to: invite.email,
          inviterName: invite.invitedByName,
          budgetName: ctxBudgetName,
          role: invite.role,
          url: url(token),
        })
        .catch(() => undefined);
      return false;
    }
    try {
      await deps.sendInvite({
        to: invite.email,
        inviterName: invite.invitedByName,
        budgetName: ctxBudgetName,
        role: invite.role,
        url: url(token),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** A pending invite that belongs to the budget in the path. Another budget's id is not_found. */
  async function loadPending(
    executor: Executor,
    budgetId: string,
    inviteId: string,
  ): Promise<Invite> {
    const [row] = await executor
      .select(inviteColumns)
      .from(schema.budgetInvites)
      .innerJoin(
        schema.user,
        eq(schema.user.id, schema.budgetInvites.invitedBy),
      )
      .where(
        and(
          eq(schema.budgetInvites.id, inviteId),
          eq(schema.budgetInvites.budgetId, budgetId),
          isNull(schema.budgetInvites.acceptedAt),
          isNull(schema.budgetInvites.revokedAt),
        ),
      );
    if (!row) throw notFound("Invite");
    return toInvite(row);
  }

  /** The invite behind a token, only while it is usable. Every failure is the same `not_found`. */
  async function findUsable(executor: Executor, token: string) {
    const [row] = await executor
      .select({
        id: schema.budgetInvites.id,
        budgetId: schema.budgetInvites.budgetId,
        email: schema.budgetInvites.email,
        role: schema.budgetInvites.role,
        budgetName: schema.budgets.name,
        inviterName: schema.user.name,
      })
      .from(schema.budgetInvites)
      .innerJoin(
        schema.budgets,
        eq(schema.budgets.id, schema.budgetInvites.budgetId),
      )
      .innerJoin(
        schema.user,
        eq(schema.user.id, schema.budgetInvites.invitedBy),
      )
      .where(
        and(
          eq(schema.budgetInvites.tokenHash, hashToken(token)),
          pending(new Date()),
        ),
      );
    if (!row) throw notFound("Invite");
    return row;
  }

  return {
    async list(actor: Actor, budgetId: string): Promise<Invite[]> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const rows = await ctx.db
        .select(inviteColumns)
        .from(schema.budgetInvites)
        .innerJoin(
          schema.user,
          eq(schema.user.id, schema.budgetInvites.invitedBy),
        )
        .where(
          and(
            eq(schema.budgetInvites.budgetId, ctx.budgetId),
            isNull(schema.budgetInvites.acceptedAt),
            isNull(schema.budgetInvites.revokedAt),
          ),
        )
        .orderBy(schema.budgetInvites.createdAt);
      return rows.map(toInvite);
    },

    async create(
      actor: Actor,
      budgetId: string,
      body: CreateInviteBody,
    ): Promise<InviteCreated> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const email = normalise(body.email);
      const token = newToken();
      const now = new Date();

      const invite = await db.transaction(async tx => {
        const [member] = await tx
          .select({ id: schema.user.id })
          .from(schema.budgetMembers)
          .innerJoin(
            schema.user,
            eq(schema.user.id, schema.budgetMembers.userId),
          )
          .where(
            and(
              eq(schema.budgetMembers.budgetId, ctx.budgetId),
              sql`lower(${schema.user.email}) = ${email}`,
            ),
          );
        if (member) throw conflict("That person is already a member");

        // An expired, never-accepted invite must not block a fresh one for the same address.
        await tx
          .update(schema.budgetInvites)
          .set({ revokedAt: now })
          .where(
            and(
              eq(schema.budgetInvites.budgetId, ctx.budgetId),
              eq(schema.budgetInvites.email, email),
              isNull(schema.budgetInvites.acceptedAt),
              isNull(schema.budgetInvites.revokedAt),
              lte(schema.budgetInvites.expiresAt, now),
            ),
          );

        const [open] = await tx
          .select({ n: count() })
          .from(schema.budgetInvites)
          .where(
            and(eq(schema.budgetInvites.budgetId, ctx.budgetId), pending(now)),
          );
        if ((open?.n ?? 0) >= MAX_PENDING_INVITES)
          throw conflict(
            `A budget can have at most ${MAX_PENDING_INVITES} pending invites`,
          );

        try {
          const [row] = await tx
            .insert(schema.budgetInvites)
            .values({
              budgetId: ctx.budgetId,
              email,
              role: body.role,
              tokenHash: hashToken(token),
              invitedBy: actor.userId,
              expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
            })
            .returning({ id: schema.budgetInvites.id });
          if (!row) throw new Error("invite insert returned no row");
          return loadPending(tx, ctx.budgetId, row.id);
        } catch (e) {
          if (isUniqueViolation(e))
            throw conflict("That address already has a pending invite");
          throw e;
        }
      });

      const emailSent = await deliver(ctx.budget.name, invite, token);
      return { invite, inviteUrl: url(token), emailSent };
    },

    async revoke(
      actor: Actor,
      budgetId: string,
      inviteId: string,
    ): Promise<void> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      await loadPending(ctx.db, ctx.budgetId, inviteId);
      await ctx.db
        .update(schema.budgetInvites)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.budgetInvites.id, inviteId),
            eq(schema.budgetInvites.budgetId, ctx.budgetId),
          ),
        );
    },

    /** New token and expiry. The old token stops working because only the new hash is kept. */
    async resend(
      actor: Actor,
      budgetId: string,
      inviteId: string,
    ): Promise<InviteCreated> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      await loadPending(ctx.db, ctx.budgetId, inviteId);
      const token = newToken();
      await ctx.db
        .update(schema.budgetInvites)
        .set({
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        })
        .where(
          and(
            eq(schema.budgetInvites.id, inviteId),
            eq(schema.budgetInvites.budgetId, ctx.budgetId),
          ),
        );
      const invite = await loadPending(ctx.db, ctx.budgetId, inviteId);
      const emailSent = await deliver(ctx.budget.name, invite, token);
      return { invite, inviteUrl: url(token), emailSent };
    },

    /** Public, by possession of the token. */
    async preview(token: string): Promise<InvitePreview> {
      const row = await findUsable(db, token);
      return {
        budgetName: row.budgetName,
        inviterName: row.inviterName,
        role: row.role,
        emailMasked: maskEmail(row.email),
        usable: true,
      };
    },

    async accept(actor: Actor, token: string): Promise<AcceptInviteResponse> {
      return db.transaction(async tx => {
        const invite = await findUsable(tx, token);
        const [u] = await tx
          .select({ email: schema.user.email })
          .from(schema.user)
          .where(eq(schema.user.id, actor.userId));
        if (!u || normalise(u.email) !== invite.email) throw forbidden();

        // Single use: only the request that flips accepted_at wins.
        const claimed = await tx
          .update(schema.budgetInvites)
          .set({ acceptedAt: new Date(), acceptedBy: actor.userId })
          .where(
            and(
              eq(schema.budgetInvites.id, invite.id),
              isNull(schema.budgetInvites.acceptedAt),
              isNull(schema.budgetInvites.revokedAt),
            ),
          )
          .returning({ id: schema.budgetInvites.id });
        if (claimed.length === 0) throw notFound("Invite");

        // Already a member: no-op, the existing role is kept.
        await tx
          .insert(schema.budgetMembers)
          .values({
            budgetId: invite.budgetId,
            userId: actor.userId,
            role: invite.role,
          })
          .onConflictDoNothing();
        return { budgetId: invite.budgetId };
      });
    },
  };
}
