"use client";

import { useRef, useState, type FormEvent } from "react";
import type { Transaction } from "@kash/contract";
import { parseMoney, currencyExponent } from "@kash/core/money";
import { Button } from "@/components/ui/button";
import { ErrorText, Input, Select } from "@/components/ui";
import { ApiError } from "@kash/api-client";
import { api } from "@/lib/api";
import { centsToInput, formatMoney, todayLocal } from "@/lib/format";
import { useBudget, useLoad } from "@/components/use-budget";

type Kind = "expense" | "income";
interface Row {
  key: number;
  name: string;
  amount: string;
  date: string;
  categoryId: string;
  /** Empty: the default account. */
  accountId: string;
  /** Money back for a purchase in the category, on the expense side only. */
  refund: boolean;
}

let nextKey = 1;
const blank = (): Row => ({
  key: nextKey++,
  name: "",
  amount: "",
  date: todayLocal(),
  categoryId: "",
  accountId: "",
  refund: false,
});
const message = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : e instanceof Error
      ? e.message
      : "Something went wrong";

export function TransactionsView({
  budgetId,
  kind,
}: {
  budgetId: string;
  kind: Kind;
}) {
  const { canWrite, online, currency } = useBudget(budgetId);
  const exponent = currencyExponent(currency);
  const noun = kind === "expense" ? "expense" : "income";
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [error, setError] = useState<string>();
  const [issues, setIssues] = useState<string[]>([]);
  const [editing, setEditing] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);

  const cats = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const list = useLoad(
    () =>
      api.listTransactions({
        params: { budgetId },
        query: { type: kind, limit: 200 },
      }),
    [budgetId, kind],
  );
  // M10: an income row takes income categories, an expense row expense categories.
  const activeCats =
    cats.data?.items.filter(c => c.isActive && c.kind === kind) ?? [];
  const accounts = useLoad(
    () => api.listAccounts({ params: { budgetId } }),
    [budgetId],
  );
  const allAccounts = accounts.data?.items ?? [];
  const activeAccounts = allAccounts.filter(a => a.isActive);
  // With one account the selector stays out of the way (M10 UI).
  const showAccounts = allAccounts.length > 1;
  const accountName = (id: string) =>
    allAccounts.find(a => a.id === id)?.name ?? "";
  const catName = (id: string | null) =>
    cats.data?.items.find(c => c.id === id)?.name ?? "";

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const filled = rows.filter(r => r.name.trim() || r.amount.trim());
    const items = [];
    for (const [i, r] of filled.entries()) {
      const cents = parseMoney(r.amount, exponent);
      if (!r.name.trim() || cents === null || cents <= 0)
        return setError(`Row ${i + 1}: enter a name and a positive amount`);
      if (r.refund && !r.categoryId)
        return setError(`Row ${i + 1}: a refund needs a category`);
      items.push({
        type: r.refund ? ("refund" as const) : kind,
        name: r.name.trim(),
        amountCents: cents,
        date: r.date,
        categoryId: r.categoryId || null,
        ...(r.accountId ? { accountId: r.accountId } : {}),
      });
    }
    if (items.length === 0) return setError("Add at least one row");
    try {
      await api.createTransactions({ params: { budgetId }, body: { items } });
      setRows([blank()]);
      setIssues([]);
      list.reload();
    } catch (err) {
      setError(message(err));
    }
  }

  async function importCsv(file: File) {
    setError(undefined);
    try {
      const r = await api.importCsvPreview({ params: { budgetId }, file });
      setRows(
        r.candidates.map(c => ({
          key: nextKey++,
          name: c.name,
          amount: centsToInput(c.amountCents, currency),
          date: c.date,
          categoryId: c.suggestedCategoryId ?? "",
          accountId: "",
          refund: false,
        })),
      );
      setIssues(
        r.issues.map(
          i => `Row ${i.row}${i.name ? ` (${i.name})` : ""}: ${i.message}`,
        ),
      );
    } catch (err) {
      setError(message(err));
      if (err instanceof ApiError && Array.isArray(err.details))
        setIssues(
          (err.details as { row: number; message: string }[]).map(
            i => `Row ${i.row}: ${i.message}`,
          ),
        );
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function saveEdit(t: Transaction, form: FormData) {
    const cents = parseMoney(String(form.get("amount")), exponent);
    if (cents === null || cents <= 0)
      return setError("Enter a positive amount");
    try {
      await api.updateTransaction({
        params: { budgetId, transactionId: t.id },
        body: {
          name: String(form.get("name")),
          amountCents: cents,
          date: String(form.get("date")),
          categoryId: String(form.get("categoryId")) || null,
          ...(form.get("accountId")
            ? { accountId: String(form.get("accountId")) }
            : {}),
        },
      });
      setEditing(undefined);
      list.reload();
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">
        {kind === "expense" ? "Expenses" : "Incomes"}
      </h1>

      {canWrite ? (
        <form
          onSubmit={submit}
          className="flex flex-col gap-2"
          aria-label={`Add ${noun}s`}
        >
          {!online ? (
            <p className="text-sm text-muted-foreground">
              You are offline. Adding is disabled until you reconnect.
            </p>
          ) : null}
          <fieldset disabled={!online} className="contents">
            {rows.map((r, i) => (
              <div
                key={r.key}
                className={`grid grid-cols-2 gap-2 ${
                  showAccounts
                    ? "md:grid-cols-[2fr_1fr_1fr_1.5fr_1.2fr_auto]"
                    : "md:grid-cols-[2fr_1fr_1fr_1.5fr_auto]"
                }`}
              >
                <Input
                  aria-label={`Name ${i + 1}`}
                  placeholder="Name"
                  value={r.name}
                  onChange={e => setRow(r.key, { name: e.target.value })}
                />
                <Input
                  aria-label={`Amount ${i + 1}`}
                  placeholder="0.00"
                  inputMode="decimal"
                  value={r.amount}
                  onChange={e => setRow(r.key, { amount: e.target.value })}
                />
                <Input
                  aria-label={`Date ${i + 1}`}
                  type="date"
                  value={r.date}
                  onChange={e => setRow(r.key, { date: e.target.value })}
                />
                <Select
                  aria-label={`Category ${i + 1}`}
                  value={r.categoryId}
                  onChange={e => setRow(r.key, { categoryId: e.target.value })}
                >
                  <option value="">Uncategorised</option>
                  {activeCats.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                {showAccounts ? (
                  <Select
                    aria-label={`Account ${i + 1}`}
                    value={r.accountId}
                    onChange={e => setRow(r.key, { accountId: e.target.value })}
                  >
                    {activeAccounts.map(a => (
                      <option key={a.id} value={a.isDefault ? "" : a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Remove row ${i + 1}`}
                  onClick={() =>
                    setRows(rs =>
                      rs.length > 1 ? rs.filter(x => x.key !== r.key) : rs,
                    )
                  }
                >
                  ✕
                </Button>
                {kind === "expense" ? (
                  <label className="col-span-full flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Row ${i + 1} is a refund`}
                      checked={r.refund}
                      onChange={e =>
                        setRow(r.key, { refund: e.target.checked })
                      }
                    />
                    This is a refund
                  </label>
                ) : null}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRows(rs => [...rs, blank()])}
              >
                Add row
              </Button>
              {kind === "expense" ? (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,text/csv"
                    hidden
                    data-testid="csv-input"
                    onChange={e =>
                      e.target.files?.[0] && void importCsv(e.target.files[0])
                    }
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileRef.current?.click()}
                  >
                    Import CSV
                  </Button>
                </>
              ) : null}
              <Button type="submit">Save {noun}s</Button>
            </div>
          </fieldset>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          You have read-only access to this budget.
        </p>
      )}

      <ErrorText>{error}</ErrorText>
      {issues.length > 0 ? (
        <ul
          className="list-disc pl-5 text-sm text-warning"
          aria-label="Import issues"
        >
          {issues.map(i => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th>Date</th>
              <th>Name</th>
              <th>Category</th>
              {showAccounts ? <th>Account</th> : null}
              <th className="text-right">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data?.items.map(t =>
              editing === t.id ? (
                <tr key={t.id} className="border-t border-border">
                  <td colSpan={showAccounts ? 6 : 5} className="py-2">
                    <form
                      onSubmit={e => {
                        e.preventDefault();
                        void saveEdit(t, new FormData(e.currentTarget));
                      }}
                      className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_2fr_1.5fr_1fr_auto]"
                    >
                      <Input
                        name="date"
                        type="date"
                        defaultValue={t.date}
                        aria-label="Date"
                      />
                      <Input
                        name="name"
                        defaultValue={t.name}
                        aria-label="Name"
                      />
                      <Select
                        name="categoryId"
                        defaultValue={t.categoryId ?? ""}
                        aria-label="Category"
                      >
                        <option value="">Uncategorised</option>
                        {/* The row's own category stays offered when deactivated. */}
                        {cats.data?.items
                          .filter(
                            c =>
                              c.id === t.categoryId ||
                              (c.isActive && c.kind === kind),
                          )
                          .map(c => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                      </Select>
                      {showAccounts ? (
                        <Select
                          name="accountId"
                          defaultValue={t.accountId}
                          aria-label="Account"
                        >
                          {allAccounts
                            .filter(a => a.isActive || a.id === t.accountId)
                            .map(a => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </Select>
                      ) : null}
                      <Input
                        name="amount"
                        defaultValue={centsToInput(t.amountCents, currency)}
                        aria-label="Amount"
                      />
                      <Button type="submit" size="sm">
                        Save
                      </Button>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={t.id} className="border-t border-border">
                  <td className="py-2">{t.date}</td>
                  <td>
                    {t.name}
                    {t.type === "refund" ? (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        Refund
                      </span>
                    ) : null}
                    {t.source !== "manual" ? (
                      <span
                        className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                        title={`Imported via ${t.source}`}
                      >
                        {t.source}
                      </span>
                    ) : null}
                  </td>
                  <td>{catName(t.categoryId)}</td>
                  {showAccounts ? <td>{accountName(t.accountId)}</td> : null}
                  <td className="text-right">
                    {t.type === "refund" ? "+" : ""}
                    {formatMoney(t.amountCents, currency)}
                  </td>
                  <td className="space-x-1 text-right">
                    {canWrite ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!online}
                          onClick={() => setEditing(t.id)}
                          aria-label={`Edit ${t.name}`}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${t.name}`}
                          disabled={!online}
                          onClick={async () => {
                            await api.deleteTransaction({
                              params: { budgetId, transactionId: t.id },
                            });
                            list.reload();
                          }}
                        >
                          Delete
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
