import {
  ProviderError,
  toCents,
  type BankSyncProvider,
  type ProviderTransaction,
} from "./types";

const BASE = {
  sandbox: "https://sandbox.plaid.com",
  development: "https://development.plaid.com",
  production: "https://production.plaid.com",
} as const;

export interface PlaidOptions {
  clientId?: string | undefined;
  secret?: string | undefined;
  env: keyof typeof BASE;
  fetch?: typeof fetch;
}

interface PlaidTx {
  transaction_id: string;
  account_id: string;
  date: string;
  amount: number;
  name?: string;
  merchant_name?: string | null;
  pending: boolean;
}

/** Plaid: positive amounts are money out (expense), negative are money in. */
export function mapPlaidTransaction(t: PlaidTx): ProviderTransaction {
  return {
    externalId: t.transaction_id,
    accountExternalId: t.account_id,
    date: t.date,
    name: (t.merchant_name || t.name || "Unknown").trim(),
    amountCents: toCents(t.amount),
    type: t.amount >= 0 ? "expense" : "income",
    pending: t.pending,
  };
}

export function plaidProvider(o: PlaidOptions): BankSyncProvider {
  const doFetch = o.fetch ?? fetch;
  const call = async <T>(
    path: string,
    body: Record<string, unknown>,
  ): Promise<T> => {
    let res: Response;
    try {
      res = await doFetch(`${BASE[o.env]}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: o.clientId,
          secret: o.secret,
          ...body,
        }),
      });
    } catch {
      throw new ProviderError("transient", "Could not reach Plaid");
    }
    const json = (await res.json().catch(() => ({}))) as {
      error_code?: string;
      error_type?: string;
    };
    if (!res.ok) {
      // Only the error code is surfaced: bodies can echo request fields.
      if (json.error_code === "ITEM_LOGIN_REQUIRED")
        throw new ProviderError("auth", "Plaid needs you to log in again");
      if (json.error_code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION")
        throw new ProviderError(
          "transient",
          "Data changed during sync; will retry",
        );
      throw new ProviderError(
        res.status >= 500 ? "transient" : "transient",
        `Plaid error ${json.error_code ?? res.status}`,
      );
    }
    return json as T;
  };

  return {
    id: "plaid",
    isConfigured: () => Boolean(o.clientId && o.secret),
    async startLink({ userId, existingSecret }) {
      const r = await call<{ link_token: string }>("/link/token/create", {
        client_name: "Kash",
        language: "en",
        country_codes: ["US"],
        user: { client_user_id: userId },
        ...(existingSecret
          ? { access_token: existingSecret }
          : {
              products: ["transactions"],
              transactions: { days_requested: 90 },
            }),
      });
      return { linkToken: r.link_token };
    },
    async completeLink({ publicToken }) {
      if (!publicToken) throw new ProviderError("auth", "Missing public token");
      const r = await call<{ access_token: string; item_id: string }>(
        "/item/public_token/exchange",
        { public_token: publicToken },
      );
      return { secret: r.access_token, externalId: r.item_id };
    },
    async listAccounts(secret) {
      const r = await call<{
        accounts: {
          account_id: string;
          name: string;
          mask: string | null;
          subtype?: string | null;
          type: string;
        }[];
      }>("/accounts/get", { access_token: secret });
      return r.accounts.map(a => ({
        externalId: a.account_id,
        name: a.name,
        mask: a.mask,
        type: a.subtype ?? a.type,
      }));
    },
    async sync(secret, cursor, since) {
      const added: ProviderTransaction[] = [];
      const modified: ProviderTransaction[] = [];
      const removedIds: string[] = [];
      let next = cursor ?? undefined;
      let more = true;
      while (more) {
        const r = await call<{
          added: PlaidTx[];
          modified: PlaidTx[];
          removed: { transaction_id: string }[];
          next_cursor: string;
          has_more: boolean;
        }>("/transactions/sync", {
          access_token: secret,
          count: 500,
          ...(next ? { cursor: next } : {}),
        });
        added.push(...r.added.map(mapPlaidTransaction));
        modified.push(...r.modified.map(mapPlaidTransaction));
        removedIds.push(...r.removed.map(x => x.transaction_id));
        next = r.next_cursor || next;
        more = r.has_more;
      }
      const recent = (t: ProviderTransaction) => t.date >= since;
      return {
        added: added.filter(recent),
        modified: modified.filter(recent),
        removedIds,
        nextCursor: next ?? null,
      };
    },
    async disconnect(secret) {
      await call("/item/remove", { access_token: secret });
    },
  };
}
