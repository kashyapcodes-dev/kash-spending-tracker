import {
  ProviderError,
  type BankSyncProvider,
  type ProviderAccount,
  type ProviderTransaction,
  type SyncResult,
} from "./types";

/** A scripted bank for tests (M5) and for `KASH_FAKE_BANK`. Never talks to the network. */
export class FakeBank {
  accounts: ProviderAccount[] = [
    { externalId: "acc-1", name: "Checking", mask: "1111", type: "checking" },
    { externalId: "acc-2", name: "Savings", mask: "2222", type: "savings" },
  ];
  /** What the next `sync` returns (consumed). */
  queue: SyncResult[] = [];
  fail: ProviderError | null = null;
  disconnected: string[] = [];
  syncCalls: { secret: string; cursor: string | null; since: string }[] = [];
  constructor(public secretPrefix = "fake-access-token") {}

  provider(id: "plaid" | "simplefin" = "plaid"): BankSyncProvider {
    return {
      id,
      isConfigured: () => true,
      startLink: async () => ({ linkToken: "link-fake", instructions: "fake" }),
      completeLink: async input => ({
        secret: `${this.secretPrefix}-${input.publicToken ?? input.setupToken ?? "x"}`,
        externalId: "item-1",
        institutionName: "Fake Bank",
      }),
      listAccounts: async () => this.accounts,
      sync: async (secret, cursor, since) => {
        this.syncCalls.push({ secret, cursor, since });
        if (this.fail) throw this.fail;
        return (
          this.queue.shift() ?? {
            added: [],
            modified: [],
            removedIds: [],
            nextCursor: cursor,
          }
        );
      },
      disconnect: async secret => {
        this.disconnected.push(secret);
      },
    };
  }
}

export const fakeTx = (
  over: Partial<ProviderTransaction> & { externalId: string },
): ProviderTransaction => ({
  accountExternalId: "acc-1",
  date: "2026-11-05",
  name: "Fake Coffee",
  amountCents: 450,
  type: "expense",
  pending: false,
  ...over,
});
