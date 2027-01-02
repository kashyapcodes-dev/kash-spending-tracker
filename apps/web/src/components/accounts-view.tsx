"use client";

import { useState, type FormEvent } from "react";
import { ACCOUNT_KINDS, type Account, type AccountKind } from "@kash/contract";
import { currencyExponent, parseMoney } from "@kash/core/money";
import { ApiError } from "@kash/api-client";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { centsToInput, formatMoney, todayLocal } from "@/lib/format";
import { useBudget, useLoad } from "@/components/use-budget";

const KIND_LABEL: Record<AccountKind, string> = {
  cash: "Cash",
  checking: "Checking",
  savings: "Savings",
  credit: "Credit card",
};

const msg = (e: unknown) =>
  e instanceof ApiError || e instanceof Error
    ? e.message
    : "Something went wrong";

/** Signed amount from a text box ("-250.00" or "(250.00)" is money owed). */
const signedInput = (cents: number, currency: string) =>
  `${cents < 0 ? "-" : ""}${centsToInput(cents, currency)}`;

/**
 * M10: where money sits inside the budget. Balances are opening balance plus every row in or
 * out of the account; a transfer moves money between two accounts and is neither income nor
 * expense.
 */
export function AccountsView({ budgetId }: { budgetId: string }) {
  const {
    budget,
    canWrite: roleCanWrite,
    online,
    currency,
  } = useBudget(budgetId);
  const canWrite = roleCanWrite && online;
  const isOwner = budget?.role === "owner";
  const exponent = currencyExponent(currency);
  const money = (c: number) => formatMoney(c, currency);
  const accounts = useLoad(
    () => api.listAccounts({ params: { budgetId } }),
    [budgetId],
  );
  const transfers = useLoad(
    () =>
      api.listTransactions({
        params: { budgetId },
        query: { type: "transfer", limit: 50 },
      }),
    [budgetId],
  );
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const list = accounts.data?.items ?? [];
  const active = list.filter(a => a.isActive);
  const nameOf = (id: string | null) => list.find(a => a.id === id)?.name ?? "";
  const total = list.reduce((s, a) => s + a.balanceCents, 0);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      accounts.reload();
      transfers.reload();
      if (done) setNotice(done);
      return true;
    } catch (e) {
      setError(msg(e));
      return false;
    }
  }

  const opening = (raw: string) => {
    const t = raw.trim();
    return t === "" ? 0 : parseMoney(t, exponent);
  };

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const d = new FormData(form);
    const cents = opening(String(d.get("opening")));
    if (cents === null) return setError("Enter a valid opening balance");
    const ok = await act(
      () =>
        api.createAccount({
          params: { budgetId },
          body: {
            name: String(d.get("name")),
            kind: String(d.get("kind")) as AccountKind,
            openingBalanceCents: cents,
            openingDate: String(d.get("openingDate")),
          },
        }),
      "Account added.",
    );
    if (ok) form.reset();
  }

  async function save(a: Account, d: FormData) {
    const cents = opening(String(d.get("opening")));
    if (cents === null) return setError("Enter a valid opening balance");
    const ok = await act(() =>
      api.updateAccount({
        params: { budgetId, accountId: a.id },
        body: {
          name: String(d.get("name")),
          kind: String(d.get("kind")) as AccountKind,
          openingBalanceCents: cents,
          openingDate: String(d.get("openingDate")),
        },
      }),
    );
    if (ok) setEditing(undefined);
  }

  async function transfer(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const d = new FormData(form);
    const cents = parseMoney(String(d.get("amount")), exponent);
    if (cents === null || cents <= 0)
      return setError("Enter a positive amount");
    const from = String(d.get("from"));
    const to = String(d.get("to"));
    const ok = await act(
      () =>
        api.createTransactions({
          params: { budgetId },
          body: {
            items: [
              {
                type: "transfer",
                name: String(d.get("name")).trim() || "Transfer",
                amountCents: cents,
                date: String(d.get("date")),
                accountId: from,
                toAccountId: to,
              },
            ],
          },
        }),
      `Moved ${money(cents)} from ${nameOf(from)} to ${nameOf(to)}.`,
    );
    if (ok) form.reset();
  }

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">Accounts</h1>
        <p className="text-sm text-muted-foreground">
          Total across accounts:{" "}
          <span
            className="font-semibold text-foreground"
            data-testid="accounts-total"
          >
            {money(total)}
          </span>
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        Accounts are where the money sits. Moving money between them is a
        transfer: it changes balances but is neither income nor an expense.
      </p>
      {roleCanWrite && !online ? (
        <p className="text-sm text-muted-foreground">
          You are offline. Editing is disabled until you reconnect.
        </p>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th>Account</th>
              <th>Kind</th>
              <th>Opening</th>
              <th className="text-right">Balance</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map(a =>
              editing === a.id ? (
                <tr key={a.id} className="border-t border-border">
                  <td colSpan={5} className="py-2">
                    <form
                      aria-label={`Edit ${a.name}`}
                      className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                      onSubmit={e => {
                        e.preventDefault();
                        void save(a, new FormData(e.currentTarget));
                      }}
                    >
                      <Input
                        name="name"
                        defaultValue={a.name}
                        aria-label="Account name"
                        required
                      />
                      <Select
                        name="kind"
                        defaultValue={a.kind}
                        aria-label="Kind"
                      >
                        {ACCOUNT_KINDS.map(k => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </Select>
                      <Input
                        name="opening"
                        defaultValue={signedInput(
                          a.openingBalanceCents,
                          currency,
                        )}
                        aria-label="Opening balance"
                        inputMode="decimal"
                      />
                      <Input
                        name="openingDate"
                        type="date"
                        defaultValue={a.openingDate}
                        aria-label="Opening date"
                        required
                      />
                      <div className="flex gap-1">
                        <Button type="submit" size="sm">
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(undefined)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr
                  key={a.id}
                  data-testid="account-row"
                  className={`border-t border-border ${a.isActive ? "" : "text-muted-foreground"}`}
                >
                  <td className="py-2">
                    <span className="font-medium">{a.name}</span>
                    {a.isDefault ? (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        default
                      </span>
                    ) : null}
                    {!a.isActive ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        inactive
                      </span>
                    ) : null}
                  </td>
                  <td>{KIND_LABEL[a.kind]}</td>
                  <td className="text-muted-foreground">
                    {money(a.openingBalanceCents)} on {a.openingDate}
                  </td>
                  <td
                    className={`text-right font-semibold ${a.balanceCents < 0 ? "text-danger" : ""}`}
                    data-testid={`balance-${a.name}`}
                  >
                    {money(a.balanceCents)}
                  </td>
                  <td className="space-x-1 whitespace-nowrap text-right">
                    {roleCanWrite ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!online}
                          onClick={() => setEditing(a.id)}
                          aria-label={`Edit ${a.name}`}
                        >
                          Edit
                        </Button>
                        {!a.isDefault && a.isActive ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!online}
                            onClick={() =>
                              void act(() =>
                                api.updateAccount({
                                  params: { budgetId, accountId: a.id },
                                  body: { isDefault: true },
                                }),
                              )
                            }
                          >
                            Make default
                          </Button>
                        ) : null}
                        {!a.isDefault ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!online}
                            onClick={() =>
                              void act(() =>
                                api.updateAccount({
                                  params: { budgetId, accountId: a.id },
                                  body: { isActive: !a.isActive },
                                }),
                              )
                            }
                          >
                            {a.isActive ? "Deactivate" : "Activate"}
                          </Button>
                        ) : null}
                        {isOwner && !a.isDefault && a.transactionCount === 0 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!online}
                            aria-label={`Delete ${a.name}`}
                            onClick={() =>
                              void act(
                                () =>
                                  api.deleteAccount({
                                    params: { budgetId, accountId: a.id },
                                  }),
                                `Deleted ${a.name}.`,
                              )
                            }
                          >
                            Delete
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      {roleCanWrite ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <form
              onSubmit={transfer}
              aria-label="Transfer between accounts"
              className="flex flex-col gap-3"
            >
              <h2 className="font-semibold">Transfer</h2>
              {active.length < 2 ? (
                <p className="text-sm text-muted-foreground">
                  Add a second account to move money between accounts.
                </p>
              ) : null}
              <fieldset
                disabled={!canWrite || active.length < 2}
                className="contents"
              >
                <div className="grid grid-cols-2 gap-2">
                  <Field label="From">
                    <Select
                      name="from"
                      aria-label="From account"
                      defaultValue={active.find(a => a.isDefault)?.id}
                      key={`from-${active.length}`}
                    >
                      {active.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="To">
                    <Select
                      name="to"
                      aria-label="To account"
                      defaultValue={active.find(a => !a.isDefault)?.id}
                      key={`to-${active.length}`}
                    >
                      {active.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Amount">
                    <Input
                      name="amount"
                      aria-label="Transfer amount"
                      inputMode="decimal"
                      placeholder="0.00"
                      required
                    />
                  </Field>
                  <Field label="Date">
                    <Input
                      name="date"
                      type="date"
                      aria-label="Transfer date"
                      defaultValue={todayLocal()}
                      required
                    />
                  </Field>
                </div>
                <Field label="Note">
                  <Input
                    name="name"
                    aria-label="Transfer name"
                    placeholder="Transfer"
                    maxLength={500}
                  />
                </Field>
                <Button type="submit">Move money</Button>
              </fieldset>
            </form>
          </Card>

          <Card>
            <form
              onSubmit={add}
              aria-label="Add account"
              className="flex flex-col gap-3"
            >
              <h2 className="font-semibold">Add account</h2>
              <fieldset disabled={!canWrite} className="contents">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Name">
                    <Input
                      name="name"
                      aria-label="New account name"
                      required
                      maxLength={100}
                    />
                  </Field>
                  <Field label="Kind">
                    <Select
                      name="kind"
                      aria-label="New account kind"
                      defaultValue="savings"
                    >
                      {ACCOUNT_KINDS.map(k => (
                        <option key={k} value={k}>
                          {KIND_LABEL[k]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Opening balance">
                    <Input
                      name="opening"
                      aria-label="New account opening balance"
                      inputMode="decimal"
                      placeholder="0.00 (negative if owed)"
                    />
                  </Field>
                  <Field label="Opening date">
                    <Input
                      name="openingDate"
                      type="date"
                      aria-label="New account opening date"
                      defaultValue={todayLocal()}
                      required
                    />
                  </Field>
                </div>
                <Button type="submit" variant="outline">
                  Add account
                </Button>
              </fieldset>
            </form>
          </Card>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          You have read-only access to this budget.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Recent transfers</h2>
        {transfers.data?.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No transfers yet.</p>
        ) : null}
        <table className="w-full text-sm">
          <tbody>
            {transfers.data?.items.map(t => (
              <tr
                key={t.id}
                data-testid="transfer-row"
                className="border-t border-border"
              >
                <td className="py-2">{t.date}</td>
                <td>{t.name}</td>
                <td className="text-muted-foreground">
                  {nameOf(t.accountId)} → {nameOf(t.toAccountId)}
                </td>
                <td className="text-right">{money(t.amountCents)}</td>
                <td className="text-right">
                  {roleCanWrite ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!online}
                      aria-label={`Delete transfer ${t.name}`}
                      onClick={() =>
                        void act(() =>
                          api.deleteTransaction({
                            params: { budgetId, transactionId: t.id },
                          }),
                        )
                      }
                    >
                      Delete
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
