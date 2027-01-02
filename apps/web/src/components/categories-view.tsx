"use client";

import { useState, type FormEvent } from "react";
import { FundLinks } from "@/components/fund-links";
import { FundsPanel } from "@/components/funds-panel";
import { Button } from "@/components/ui/button";
import { ErrorText, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useBudget, useLoad } from "@/components/use-budget";
import { centsToInput } from "@/lib/format";
import { currencyExponent, parseMoney } from "@kash/core/money";

export function CategoriesView({ budgetId }: { budgetId: string }) {
  const { canWrite: roleCanWrite, online, currency } = useBudget(budgetId);
  const canWrite = roleCanWrite && online;
  const { data, reload } = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const targets = useLoad(
    () => api.listCategoryTargets({ params: { budgetId } }),
    [budgetId],
  );
  const targetOf = (id: string) =>
    targets.data?.items.find(t => t.categoryId === id)?.amountCents;
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<string>();

  const act = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await fn();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  };

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name"));
    const kind = data.get("kind") === "income" ? "income" : "expense";
    await act(() =>
      api.createCategory({ params: { budgetId }, body: { name, kind } }),
    );
    form.reset();
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Categories</h1>
      {roleCanWrite && !online ? (
        <p className="text-sm text-muted-foreground">
          You are offline. Editing is disabled until you reconnect.
        </p>
      ) : null}
      {roleCanWrite ? (
        <form onSubmit={add} className="flex max-w-md gap-2">
          <Input
            name="name"
            placeholder="New category"
            aria-label="New category name"
            required
            minLength={2}
          />
          <Select
            name="kind"
            aria-label="New category kind"
            defaultValue="expense"
            className="w-36"
          >
            <option value="expense">Money out</option>
            <option value="income">Money in</option>
          </Select>
          <Button type="submit" disabled={!online}>
            Add
          </Button>
        </form>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <div className="max-w-2xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th>Name</th>
              <th>Kind</th>
              <th>Transactions</th>
              <th>Monthly target</th>
              <th>Active</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.map(c => (
              <tr key={c.id} className="border-t border-border">
                <td className="py-2">
                  {editing === c.id ? (
                    <form
                      onSubmit={e => {
                        e.preventDefault();
                        const name = String(
                          new FormData(e.currentTarget).get("name"),
                        );
                        void act(() =>
                          api.updateCategory({
                            params: { budgetId, categoryId: c.id },
                            body: { name },
                          }),
                        ).then(() => setEditing(undefined));
                      }}
                      className="flex gap-2"
                    >
                      <Input
                        name="name"
                        defaultValue={c.name}
                        aria-label="Category name"
                        required
                        minLength={2}
                      />
                      <Button type="submit" size="sm">
                        Save
                      </Button>
                    </form>
                  ) : (
                    c.name
                  )}
                </td>
                <td data-testid={`kind-${c.name}`}>
                  {c.kind === "income" ? "Money in" : "Money out"}
                </td>
                <td>{c.transactionCount}</td>
                <td>
                  {c.kind === "income" ? (
                    <span className="text-muted-foreground">-</span>
                  ) : roleCanWrite ? (
                    <form
                      className="flex gap-1"
                      onSubmit={e => {
                        e.preventDefault();
                        const raw = String(
                          new FormData(e.currentTarget).get("target"),
                        ).trim();
                        const cents =
                          raw === ""
                            ? null
                            : parseMoney(raw, currencyExponent(currency));
                        if (raw !== "" && cents === null) {
                          setError("Enter a valid target amount");
                          return;
                        }
                        void act(async () => {
                          if (cents === null)
                            await api.deleteCategoryTarget({
                              params: { budgetId, categoryId: c.id },
                            });
                          else
                            await api.setCategoryTarget({
                              params: { budgetId, categoryId: c.id },
                              body: { amountCents: cents },
                            });
                          targets.reload();
                        });
                      }}
                    >
                      <Input
                        name="target"
                        key={`${c.id}-${targetOf(c.id) ?? "none"}`}
                        defaultValue={
                          targetOf(c.id) === undefined
                            ? ""
                            : centsToInput(targetOf(c.id) ?? 0, currency)
                        }
                        placeholder="No target"
                        aria-label={`${c.name} monthly target`}
                        disabled={!online}
                        className="w-28"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        disabled={!online}
                        aria-label={`Save ${c.name} target`}
                      >
                        Set
                      </Button>
                    </form>
                  ) : targetOf(c.id) === undefined ? (
                    "None"
                  ) : (
                    centsToInput(targetOf(c.id) ?? 0, currency)
                  )}
                </td>
                <td>
                  <label className="inline-flex h-11 w-11 items-center justify-center">
                    <input
                      type="checkbox"
                      aria-label={`${c.name} active`}
                      checked={c.isActive}
                      disabled={!canWrite}
                      onChange={e =>
                        void act(() =>
                          api.updateCategory({
                            params: { budgetId, categoryId: c.id },
                            body: { isActive: e.target.checked },
                          }),
                        )
                      }
                    />
                  </label>
                </td>
                <td className="space-x-2 text-right">
                  {roleCanWrite ? (
                    <>
                      <Button
                        variant="ghost"
                        disabled={!online}
                        size="sm"
                        onClick={() => setEditing(c.id)}
                      >
                        Rename
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={!online}
                        size="sm"
                        onClick={() => {
                          if (
                            confirm(
                              `Delete "${c.name}"? Its ${c.transactionCount} transactions become uncategorised.`,
                            )
                          ) {
                            void act(() =>
                              api.deleteCategory({
                                params: { budgetId, categoryId: c.id },
                              }),
                            );
                          }
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FundLinks
        budgetId={budgetId}
        categories={data?.items ?? []}
        canEdit={roleCanWrite}
        online={online}
        onChange={reload}
      />
      <FundsPanel
        budgetId={budgetId}
        currency={currency}
        refreshKey={`${JSON.stringify(data?.items)}${JSON.stringify(targets.data?.items)}`}
      />
    </section>
  );
}
