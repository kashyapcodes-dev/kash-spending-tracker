/** Normalised bank-sync types. Each adapter owns its provider's sign convention. */
export interface ProviderAccount {
  externalId: string;
  name: string;
  /** Last four digits only. */
  mask: string | null;
  type: string | null;
}

export interface ProviderTransaction {
  externalId: string;
  accountExternalId: string;
  /** YYYY-MM-DD */
  date: string;
  name: string;
  /** Always positive, integer minor units. */
  amountCents: number;
  type: "expense" | "income";
  pending: boolean;
}

export interface SyncResult {
  added: ProviderTransaction[];
  modified: ProviderTransaction[];
  removedIds: string[];
  nextCursor: string | null;
}

export interface LinkStart {
  /** Plaid: a link token for the browser. SimpleFIN: instructions only. */
  linkToken?: string;
  instructions?: string;
}

export interface LinkInput {
  publicToken?: string;
  setupToken?: string;
}

export interface BankSyncProvider {
  id: "plaid" | "simplefin";
  isConfigured(): boolean;
  startLink(ctx: {
    userId: string;
    existingSecret?: string;
  }): Promise<LinkStart>;
  completeLink(
    input: LinkInput,
  ): Promise<{ secret: string; externalId?: string; institutionName?: string }>;
  listAccounts(secret: string): Promise<ProviderAccount[]>;
  sync(
    secret: string,
    cursor: string | null,
    since: string,
  ): Promise<SyncResult>;
  disconnect(secret: string): Promise<void>;
}

/** `auth`: the user must reconnect. `transient`: try again later. */
export class ProviderError extends Error {
  constructor(
    readonly kind: "auth" | "transient",
    message: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export const toCents = (n: number | string): number =>
  Math.round(Math.abs(Number(n)) * 100);
