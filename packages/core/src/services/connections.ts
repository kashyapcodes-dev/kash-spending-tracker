import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type { BankConnection } from "@kash/contract";
import type { BankSyncProvider } from "@kash/integrations";
import { requireBudgetRole, type Actor, type BudgetContext } from "../authz";
import type { SecretBox } from "../crypto";
import {
  AppError,
  encryptionNotConfigured,
  notFound,
  providerNotConfigured,
  validationFailed,
} from "../errors";
import { iso } from "./util";
import { assertAccountsInBudget } from "./ledger-accounts";

/** A bank's account type, mapped onto a ledger account kind. */
export function ledgerKindOf(
  bankType: string | null | undefined,
): "checking" | "savings" | "credit" {
  const t = (bankType ?? "").toLowerCase();
  if (t.startsWith("credit")) return "credit";
  if (t.includes("saving")) return "savings";
  return "checking";
}

export interface BankDeps {
  /** Null when `APP_ENCRYPTION_KEY` is not set. */
  box: SecretBox | null;
  providers: Partial<Record<"plaid" | "simplefin", BankSyncProvider>>;
  enqueueSync(connectionId: string): Promise<void>;
  now?: () => number;
}

export const noBank: BankDeps = {
  box: null,
  providers: {},
  enqueueSync: async () => undefined,
};

export const SYNC_NOW_INTERVAL_MS = 5 * 60_000;
export const secretAad = (connectionId: string) =>
  `bank_connections:secret_encrypted:${connectionId}`;

export function connectionService(db: Database, deps: BankDeps) {
  const c = schema.bankConnections;
  const a = schema.bankAccounts;
  const lastManualSync = new Map<string, number>();
  const now = deps.now ?? Date.now;

  const needBox = (): SecretBox => {
    if (!deps.box) throw encryptionNotConfigured();
    return deps.box;
  };
  const needProvider = (id: "plaid" | "simplefin"): BankSyncProvider => {
    const p = deps.providers[id];
    if (!p?.isConfigured()) throw providerNotConfigured(id);
    return p;
  };

  async function load(ctx: BudgetContext, connectionId: string) {
    const [row] = await ctx.db
      .select()
      .from(c)
      .where(and(eq(c.id, connectionId), eq(c.budgetId, ctx.budgetId)));
    if (!row) throw notFound("Connection");
    return row;
  }

  async function toConnection(
    ctx: BudgetContext,
    row: typeof c.$inferSelect,
  ): Promise<BankConnection> {
    const accounts = await ctx.db
      .select()
      .from(a)
      .where(eq(a.connectionId, row.id))
      .orderBy(a.name);
    return {
      id: row.id,
      provider: row.provider,
      institutionName: row.institutionName,
      status: row.status,
      lastSyncedAt: row.lastSyncedAt ? iso(row.lastSyncedAt) : null,
      lastError: row.lastError,
      accounts: accounts.map(x => ({
        id: x.id,
        name: x.name,
        mask: x.mask,
        type: x.type,
        enabled: x.enabled,
        accountId: x.accountId,
      })),
    };
  }

  return {
    providers() {
      return {
        encryptionConfigured: deps.box !== null,
        providers: (["plaid", "simplefin"] as const).map(id => ({
          id,
          configured: Boolean(deps.providers[id]?.isConfigured()),
        })),
      };
    },

    async list(actor: Actor, budgetId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "viewer");
      needBox();
      const rows = await ctx.db
        .select()
        .from(c)
        .where(eq(c.budgetId, ctx.budgetId))
        .orderBy(c.createdAt);
      return { items: await Promise.all(rows.map(r => toConnection(ctx, r))) };
    },

    async startLink(
      actor: Actor,
      budgetId: string,
      provider: "plaid" | "simplefin",
    ) {
      await requireBudgetRole(db, actor, budgetId, "owner");
      needBox();
      return needProvider(provider).startLink({ userId: actor.userId });
    },

    async completeLink(
      actor: Actor,
      budgetId: string,
      input: {
        provider: "plaid" | "simplefin";
        publicToken?: string | undefined;
        setupToken?: string | undefined;
      },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const box = needBox();
      const provider = needProvider(input.provider);
      if (input.provider === "plaid" && !input.publicToken)
        throw validationFailed("publicToken is required", [
          { path: ["publicToken"], message: "Required" },
        ]);
      if (input.provider === "simplefin" && !input.setupToken)
        throw validationFailed("setupToken is required", [
          { path: ["setupToken"], message: "Required" },
        ]);
      const link = await provider.completeLink({
        ...(input.publicToken ? { publicToken: input.publicToken } : {}),
        ...(input.setupToken ? { setupToken: input.setupToken } : {}),
      });
      const accounts = await provider.listAccounts(link.secret);
      const id = randomUUID();
      const row = await db.transaction(async tx => {
        const [created] = await tx
          .insert(c)
          .values({
            id,
            budgetId: ctx.budgetId,
            provider: input.provider,
            institutionName: link.institutionName ?? null,
            externalId: link.externalId ?? null,
            secretEncrypted: box.encryptSecret(
              "bank-token",
              secretAad(id),
              link.secret,
            ),
            createdBy: actor.userId,
          })
          .returning();
        if (accounts.length > 0) {
          // M10: each bank account gets its own ledger account, named after it (made unique).
          const L = schema.accounts;
          const taken = new Set(
            (
              await tx
                .select({ name: L.name })
                .from(L)
                .where(eq(L.budgetId, ctx.budgetId))
            ).map(r => r.name.toLowerCase()),
          );
          const today = new Date().toISOString().slice(0, 10);
          for (const x of accounts) {
            const base = (x.name.trim() || "Bank account").slice(0, 80);
            const mask = x.mask ? ` ${x.mask.slice(-4)}` : "";
            let name = base;
            for (let n = 2; taken.has(name.toLowerCase()); n++)
              name = n === 2 && mask ? `${base}${mask}` : `${base} (${n})`;
            taken.add(name.toLowerCase());
            const [ledger] = await tx
              .insert(L)
              .values({
                budgetId: ctx.budgetId,
                name,
                kind: ledgerKindOf(x.type),
                openingDate: today,
              })
              .returning({ id: L.id });
            await tx.insert(a).values({
              connectionId: id,
              budgetId: ctx.budgetId,
              externalId: x.externalId,
              name: x.name,
              mask: x.mask ? x.mask.slice(-4) : null,
              type: x.type,
              accountId: ledger?.id ?? null,
            });
          }
        }
        return created as typeof c.$inferSelect;
      });
      await deps.enqueueSync(id);
      return toConnection(ctx, row);
    },

    async update(
      actor: Actor,
      budgetId: string,
      connectionId: string,
      body: {
        enabled?: boolean | undefined;
        accounts?:
          | { id: string; enabled: boolean; accountId?: string | undefined }[]
          | undefined;
      },
    ) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      needBox();
      const row = await load(ctx, connectionId);
      if (body.accounts) {
        const ids = body.accounts.map(x => x.id);
        const own = await ctx.db
          .select({ id: a.id })
          .from(a)
          .where(
            and(
              eq(a.connectionId, connectionId),
              eq(a.budgetId, ctx.budgetId),
              inArray(a.id, ids),
            ),
          );
        if (own.length !== new Set(ids).size) throw notFound("Account");
        await assertAccountsInBudget(
          ctx,
          ctx.db,
          body.accounts.map((x, i) => ({
            path: ["accounts", i, "accountId"],
            accountId: x.accountId,
          })),
          { requireActive: true },
        );
      }
      await db.transaction(async tx => {
        for (const acc of body.accounts ?? [])
          await tx
            .update(a)
            .set({
              enabled: acc.enabled,
              ...(acc.accountId !== undefined && { accountId: acc.accountId }),
            })
            .where(and(eq(a.id, acc.id), eq(a.connectionId, connectionId)));
        if (body.enabled !== undefined)
          await tx
            .update(c)
            .set({ status: body.enabled ? "active" : "disabled" })
            .where(and(eq(c.id, connectionId), eq(c.budgetId, ctx.budgetId)));
      });
      return toConnection(ctx, await load(ctx, row.id));
    },

    async syncNow(actor: Actor, budgetId: string, connectionId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      needBox();
      await load(ctx, connectionId);
      const last = lastManualSync.get(connectionId);
      if (last !== undefined && now() - last < SYNC_NOW_INTERVAL_MS)
        throw new AppError(
          "rate_limited",
          "Sync was requested recently; try again in a few minutes",
        );
      lastManualSync.set(connectionId, now());
      await deps.enqueueSync(connectionId);
      return { queued: true as const };
    },

    async startReauth(actor: Actor, budgetId: string, connectionId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const box = needBox();
      const row = await load(ctx, connectionId);
      const provider = needProvider(row.provider);
      const secret = box.decryptSecret(
        "bank-token",
        secretAad(row.id),
        row.secretEncrypted,
      );
      return provider.startLink({
        userId: actor.userId,
        existingSecret: secret,
      });
    },

    async remove(actor: Actor, budgetId: string, connectionId: string) {
      const ctx = await requireBudgetRole(db, actor, budgetId, "owner");
      const box = needBox();
      const row = await load(ctx, connectionId);
      const provider = deps.providers[row.provider];
      if (provider) {
        try {
          await provider.disconnect(
            box.decryptSecret(
              "bank-token",
              secretAad(row.id),
              row.secretEncrypted,
            ),
          );
        } catch {
          // The provider may already have dropped the item; local cleanup still proceeds.
        }
      }
      await db.transaction(async tx => {
        const accs = await tx
          .select({ id: a.id })
          .from(a)
          .where(eq(a.connectionId, connectionId));
        if (accs.length > 0)
          await tx.delete(schema.stagedTransactions).where(
            and(
              eq(schema.stagedTransactions.budgetId, ctx.budgetId),
              eq(schema.stagedTransactions.status, "pending"),
              inArray(
                schema.stagedTransactions.bankAccountId,
                accs.map(x => x.id),
              ),
            ),
          );
        await tx
          .delete(c)
          .where(and(eq(c.id, connectionId), eq(c.budgetId, ctx.budgetId)));
      });
    },

    /** Used by the webhook: connection ids for a provider item id. Needs no user. */
    async idsByExternalId(
      provider: "plaid" | "simplefin",
      externalId: string,
    ): Promise<string[]> {
      const rows = await db
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.provider, provider), eq(c.externalId, externalId)));
      return rows.map(r => r.id);
    },
  };
}
