"use client";

import { useState, type FormEvent } from "react";
import type { Account, Category, UpdateCategoryBody } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { ErrorText, Input, Select } from "@/components/ui";
import { useLoad } from "@/components/use-budget";
import { api } from "@/lib/api";

/** The kinds of account that can pay for a category. */
const FUND_KINDS: ReadonlySet<Account["kind"]> = new Set([
  "savings",
  "checking",
  "cash",
]);

/**
 * Which account pays for each expense category (ADR-0019). Editors link and unlink; viewers
 * read the links that exist.
 */
export function FundLinks({
  budgetId,
  categories,
  canEdit,
  online,
  onChange,
}: {
  budgetId: string;
  categories: Category[];
  /** The caller's role allows writing. */
  canEdit: boolean;
  online: boolean;
  onChange: () => void;
}) {
  const accounts = useLoad(
    () => api.listAccounts({ params: { budgetId } }),
    [budgetId],
  );
  const list = accounts.data?.items ?? [];
  const shown = categories.filter(
    c => c.kind === "expense" && (c.fund !== null || (canEdit && c.isActive)),
  );
  if (!accounts.data || shown.length === 0) return null;

  return (
    <section aria-label="Fund accounts" className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Fund accounts</h2>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Link a category to the account that pays for it to see what is left in
        that fund and what is still owed to checking.
      </p>
      <ErrorText>{accounts.error}</ErrorText>
      <ul className="flex max-w-2xl flex-col">
        {shown.map(c => (
          <li
            key={c.id}
            data-testid={`fund-link-${c.name}`}
            className="border-t border-border py-2 text-sm"
          >
            {canEdit ? (
              <FundForm
                // A saved or removed link starts the form over.
                key={`${c.fund?.accountId}/${c.fund?.startDate}`}
                budgetId={budgetId}
                category={c}
                accounts={list}
                online={online}
                onChange={onChange}
              />
            ) : (
              <>
                <span className="font-medium">{c.name}</span>:{" "}
                {list.find(a => a.id === c.fund?.accountId)?.name}, from{" "}
                {c.fund?.startDate}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FundForm({
  budgetId,
  category,
  accounts,
  online,
  onChange,
}: {
  budgetId: string;
  category: Category;
  accounts: Account[];
  online: boolean;
  onChange: () => void;
}) {
  const { name, fund } = category;
  const [accountId, setAccountId] = useState(fund?.accountId ?? "");
  const [startDate, setStartDate] = useState(fund?.startDate ?? "");
  const [error, setError] = useState<string>();
  // A deactivated account stays the fund it already is.
  const options = accounts.filter(
    a => a.id === fund?.accountId || (a.isActive && FUND_KINDS.has(a.kind)),
  );

  const save = async (next: UpdateCategoryBody["fund"]) => {
    setError(undefined);
    try {
      await api.updateCategory({
        params: { budgetId, categoryId: category.id },
        body: { fund: next },
      });
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save({ accountId, ...(startDate ? { startDate } : {}) });
  };

  return (
    <form
      aria-label={`${name} fund account`}
      onSubmit={submit}
      className="flex flex-wrap items-center gap-2"
    >
      <span className="w-full font-medium break-words sm:w-32">{name}</span>
      <Select
        aria-label={`${name} pays from`}
        className="w-48"
        required
        disabled={!online}
        value={accountId}
        onChange={e => {
          setAccountId(e.target.value);
          setStartDate(
            accounts.find(a => a.id === e.target.value)?.openingDate ?? "",
          );
        }}
      >
        <option value="">No fund account</option>
        {options.map(a => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </Select>
      <Input
        type="date"
        aria-label={`${name} fund start date`}
        className="w-40"
        required
        disabled={!online || !accountId}
        value={startDate}
        onChange={e => setStartDate(e.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        disabled={!online}
        aria-label={`${fund ? "Save" : "Link"} ${name} fund`}
      >
        {fund ? "Save" : "Link"}
      </Button>
      {fund ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!online}
          aria-label={`Unlink ${name} fund`}
          onClick={() => void save(null)}
        >
          Unlink
        </Button>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
