"use client";

import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { currencyExponent, parseMoney } from "@kash/core/money";
import { Button } from "@/components/ui/button";
import { ErrorText, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { todayLocal } from "@/lib/format";
import { notifyDataChanged } from "@/lib/pwa";
import { useLoad } from "@/components/use-budget";

const lastKey = (budgetId: string) => `kash:last-category:${budgetId}`;
const readLast = (budgetId: string): string => {
  try {
    return localStorage.getItem(lastKey(budgetId)) ?? "";
  } catch {
    return "";
  }
};

/**
 * Quick add (M4): a floating button on small screens and the "n" key on desktop open a sheet
 * with amount, name, category (most used first) and date. The last category is remembered, so
 * a repeat expense is: open, amount, name, save.
 */
export function QuickAdd({
  budgetId,
  currency,
}: {
  budgetId: string;
  currency: string;
}) {
  const params = useSearchParams();
  const [open, setOpen] = useState(params.get("quickadd") === "1");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const amountRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const cats = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const ordered = useMemo(
    () =>
      (cats.data?.items ?? [])
        // Quick add records expenses, so only expense categories fit (M10).
        .filter(c => c.isActive && c.kind === "expense")
        .sort(
          (a, b) =>
            b.transactionCount - a.transactionCount ||
            a.name.localeCompare(b.name),
        ),
    [cats.data],
  );

  const show = useCallback(() => {
    setSaved(false);
    setError(undefined);
    setCategoryId(readLast(budgetId));
    setOpen(true);
  }, [budgetId]);

  useEffect(() => {
    if (params.get("quickadd") === "1") show();
  }, [params, show]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        t &&
        (t.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      if (e.key === "n" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        show();
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  useEffect(() => {
    if (open) amountRef.current?.focus();
  }, [open]);

  // A remembered category that no longer exists is dropped.
  const effectiveCategory = ordered.some(c => c.id === categoryId)
    ? categoryId
    : "";

  async function save(e: FormEvent<HTMLFormElement>, another: boolean) {
    e.preventDefault();
    setError(undefined);
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const cents = parseMoney(
      String(data.get("amount")),
      currencyExponent(currency),
    );
    const name = String(data.get("name")).trim();
    if (cents === null || cents <= 0 || !name)
      return setError("Enter a name and a positive amount");
    setBusy(true);
    try {
      await api.createTransactions({
        params: { budgetId },
        body: {
          items: [
            {
              type: "expense",
              name,
              amountCents: cents,
              date: String(data.get("date")),
              categoryId: effectiveCategory || null,
            },
          ],
        },
      });
      try {
        localStorage.setItem(lastKey(budgetId), effectiveCategory);
      } catch {
        // Remembering the category is a convenience only.
      }
      notifyDataChanged();
      cats.reload();
      if (another) {
        form.reset();
        setSaved(true);
        amountRef.current?.focus();
      } else setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Add expense"
        onClick={show}
        className="fixed right-4 bottom-20 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-3xl text-primary-foreground shadow-lg md:hidden"
      >
        +
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/40 md:items-center md:justify-center"
          onClick={() => setOpen(false)}
        >
          <form
            ref={formRef}
            role="dialog"
            aria-modal="true"
            aria-label="Quick add expense"
            onClick={e => e.stopPropagation()}
            onSubmit={e => void save(e, false)}
            className="flex w-full flex-col gap-3 rounded-t-2xl border border-border bg-background p-4 pb-8 md:max-w-md md:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Add expense</h2>
              <Button
                type="button"
                variant="ghost"
                aria-label="Close"
                onClick={() => setOpen(false)}
              >
                ✕
              </Button>
            </div>
            <Field label="Amount">
              <Input
                ref={amountRef}
                name="amount"
                inputMode="decimal"
                placeholder="0.00"
                autoComplete="off"
                required
              />
            </Field>
            <Field label="Name">
              <Input name="name" autoComplete="off" required />
            </Field>
            <Field label="Category">
              <Select
                name="category"
                value={effectiveCategory}
                onChange={e => setCategoryId(e.target.value)}
              >
                <option value="">Uncategorised</option>
                {ordered.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date">
              <Input
                name="date"
                type="date"
                defaultValue={todayLocal()}
                required
              />
            </Field>
            <ErrorText>{error}</ErrorText>
            {saved ? (
              <p role="status" className="text-sm text-success">
                Saved. Add another.
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={busy}>
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                disabled={busy}
                onClick={e => {
                  const form = formRef.current;
                  if (form?.reportValidity())
                    void save(e as unknown as FormEvent<HTMLFormElement>, true);
                }}
              >
                Save and add another
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
