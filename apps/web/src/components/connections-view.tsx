"use client";

import { useState } from "react";
import type { BankConnection } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Field, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useBudget, useLoad } from "@/components/use-budget";

const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";

const STATUS: Record<BankConnection["status"], string> = {
  active: "Connected",
  needs_reauth: "Needs reconnecting",
  error: "Error",
  disabled: "Paused",
};

interface PlaidHandler {
  open(): void;
}
declare global {
  interface Window {
    Plaid?: {
      create(cfg: {
        token: string;
        onSuccess: (publicToken: string) => void;
        onExit?: () => void;
      }): PlaidHandler;
    };
  }
}

/** Plaid Link is loaded from Plaid only when someone clicks Connect (nothing third-party at boot). */
function loadPlaidLink(): Promise<NonNullable<Window["Plaid"]>> {
  return new Promise((resolve, reject) => {
    if (window.Plaid) return resolve(window.Plaid);
    const el = document.createElement("script");
    el.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    el.onload = () =>
      window.Plaid ? resolve(window.Plaid) : reject(new Error("Plaid failed"));
    el.onerror = () => reject(new Error("Could not load Plaid Link"));
    document.head.appendChild(el);
  });
}

export function ConnectionsView({ budgetId }: { budgetId: string }) {
  const { budget, online } = useBudget(budgetId);
  const isOwner = budget?.role === "owner";
  const providers = useLoad(() => api.bankProviders(), [budgetId]);
  const conns = useLoad(
    () => api.listBankConnections({ params: { budgetId } }),
    [budgetId],
  );
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [setup, setSetup] = useState("");
  const [confirming, setConfirming] = useState<string>();

  const act = async (fn: () => Promise<string | void>) => {
    setError(undefined);
    setNotice(undefined);
    try {
      const m = await fn();
      if (m) setNotice(m);
      conns.reload();
    } catch (e) {
      setError(msg(e));
    }
  };

  const ready = providers.data?.providers.find(
    p => p.id === "plaid",
  )?.configured;
  const simplefin = providers.data?.providers.find(
    p => p.id === "simplefin",
  )?.configured;
  const noKey = providers.data && !providers.data.encryptionConfigured;

  const connectPlaid = () =>
    act(async () => {
      const start = await api.startBankLink({
        params: { budgetId },
        body: { provider: "plaid" },
      });
      if (start.linkToken === "link-fake") {
        // The scripted test bank (KASH_FAKE_BANK) has no browser step.
        await api.completeBankLink({
          params: { budgetId },
          body: { provider: "plaid", publicToken: "pub-fake" },
        });
        return "Connected.";
      }
      if (!start.linkToken)
        throw new Error("Plaid did not return a link token");
      const Plaid = await loadPlaidLink();
      const token = start.linkToken;
      Plaid.create({
        token,
        onSuccess: pub =>
          void act(async () => {
            await api.completeBankLink({
              params: { budgetId },
              body: { provider: "plaid", publicToken: pub },
            });
            return "Connected. The first sync is queued.";
          }),
      }).open();
    });

  const connectSimplefin = () =>
    act(async () => {
      await api.completeBankLink({
        params: { budgetId },
        body: { provider: "simplefin", setupToken: setup.trim() },
      });
      setSetup("");
      return "Connected.";
    });

  return (
    <section className="mt-8 flex flex-col gap-4" aria-label="Bank connections">
      <h2 className="text-xl font-bold">Bank connections</h2>
      {noKey ? (
        <p
          data-testid="bank-not-configured"
          className="text-sm text-muted-foreground"
        >
          Bank sync is off because this server has no APP_ENCRYPTION_KEY, which
          protects bank access tokens. CSV import still works. See the
          self-hosting guide to turn it on.
        </p>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}

      {conns.data?.items.map(c => (
        <Card
          key={c.id}
          data-testid="bank-connection"
          className="flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{c.institutionName ?? c.provider}</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
              {c.provider}
            </span>
            <span
              data-testid="connection-status"
              className="rounded-full bg-muted px-2 py-0.5 text-xs"
            >
              {STATUS[c.status]}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {c.lastSyncedAt
              ? `Last synced ${new Date(c.lastSyncedAt).toLocaleString()}`
              : "Not synced yet"}
          </p>
          {c.lastError ? (
            <p className="text-sm text-red-600">{c.lastError}</p>
          ) : null}
          <ul className="flex flex-col gap-1">
            {c.accounts.map(a => (
              <li key={a.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  aria-label={`Sync ${a.name}`}
                  checked={a.enabled}
                  disabled={!isOwner || !online}
                  onChange={e =>
                    void act(async () => {
                      await api.updateBankConnection({
                        params: { budgetId, connectionId: c.id },
                        body: {
                          accounts: [{ id: a.id, enabled: e.target.checked }],
                        },
                      });
                    })
                  }
                />
                {a.name}
                {a.mask ? ` ••${a.mask}` : ""}
              </li>
            ))}
          </ul>
          {isOwner ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!online || c.status === "needs_reauth"}
                onClick={() =>
                  void act(async () => {
                    await api.syncBankConnection({
                      params: { budgetId, connectionId: c.id },
                    });
                    return "Sync queued. New rows appear in Review.";
                  })
                }
              >
                Sync now
              </Button>
              {c.status === "needs_reauth" ? (
                <Button
                  size="sm"
                  onClick={() =>
                    void act(async () => {
                      const r = await api.startBankReauth({
                        params: { budgetId, connectionId: c.id },
                      });
                      if (c.provider === "plaid" && r.linkToken) {
                        const Plaid = await loadPlaidLink();
                        Plaid.create({
                          token: r.linkToken,
                          onSuccess: () =>
                            void act(async () => {
                              await api.syncBankConnection({
                                params: { budgetId, connectionId: c.id },
                              });
                              return "Reconnected.";
                            }),
                        }).open();
                        return;
                      }
                      return (
                        r.instructions ??
                        "Follow your provider's steps to reconnect."
                      );
                    })
                  }
                >
                  Reconnect
                </Button>
              ) : null}
              {confirming === c.id ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void act(async () => {
                        setConfirming(undefined);
                        await api.deleteBankConnection({
                          params: { budgetId, connectionId: c.id },
                        });
                        return "Disconnected. Accepted transactions were kept.";
                      })
                    }
                  >
                    Confirm disconnect
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirming(undefined)}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(c.id)}
                >
                  Disconnect
                </Button>
              )}
            </div>
          ) : null}
        </Card>
      ))}
      {conns.data && conns.data.items.length === 0 && !noKey ? (
        <p className="text-sm text-muted-foreground">No banks connected.</p>
      ) : null}

      {isOwner && !noKey ? (
        <Card className="flex flex-col gap-3">
          <h3 className="font-semibold">Connect a bank</h3>
          {ready ? (
            <div>
              <Button disabled={!online} onClick={() => void connectPlaid()}>
                Connect with Plaid
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Plaid is not configured on this server (PLAID_CLIENT_ID and
              PLAID_SECRET).
            </p>
          )}
          {simplefin ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={e => {
                e.preventDefault();
                void connectSimplefin();
              }}
            >
              <Field label="SimpleFIN setup token">
                <Input
                  value={setup}
                  onChange={e => setSetup(e.target.value)}
                  aria-label="SimpleFIN setup token"
                  placeholder="Paste the token from SimpleFIN Bridge"
                />
              </Field>
              <Button type="submit" disabled={!setup.trim() || !online}>
                Connect with SimpleFIN
              </Button>
            </form>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
}
