"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  DATE_FORMATS,
  DELIMITERS,
  csvMappingSchema,
  type CsvMapping,
  type ImportPreset,
} from "@kash/contract";
import { mapCsv } from "@kash/core/csv-mapping";
import { currencyExponent } from "@kash/core/money";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useBudget, useLoad } from "@/components/use-budget";

const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";

interface Analysis {
  headers: string[];
  sample: string[][];
  rowCount: number;
  delimiter: CsvMapping["delimiter"];
  preset: ImportPreset | null;
}

const guess = (headers: string[], re: RegExp) =>
  headers.find(h => re.test(h)) ?? "";

function initialMapping(a: Analysis): CsvMapping {
  if (a.preset) return a.preset.mapping;
  return {
    version: 1,
    hasHeader: true,
    delimiter: a.delimiter,
    columns: {
      date: guess(a.headers, /date/i),
      name: guess(a.headers, /desc|name|payee|memo/i),
      amount: guess(a.headers, /amount|amt/i),
    },
    dateFormat: "auto",
    amountSign: "negative_is_expense",
    importIncome: true,
  };
}

export function ImportView({ budgetId }: { budgetId: string }) {
  const { canWrite, online, currency } = useBudget(budgetId);
  const presets = useLoad(
    () => api.listImportPresets({ params: { budgetId } }),
    [budgetId],
  );
  const accounts = useLoad(
    () => api.listAccounts({ params: { budgetId } }),
    [budgetId],
  );
  const activeAccounts = (accounts.data?.items ?? []).filter(a => a.isActive);
  /** Empty means the default account. */
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File>();
  const [text, setText] = useState("");
  const [analysis, setAnalysis] = useState<Analysis>();
  const [mapping, setMapping] = useState<CsvMapping>();
  const [split, setSplit] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    staged: number;
    duplicates: number;
    skippedExact: number;
  }>();

  async function pick(f: File | undefined) {
    setError(undefined);
    setInfo(undefined);
    setResult(undefined);
    setAnalysis(undefined);
    setMapping(undefined);
    setFile(f);
    if (!f) return;
    try {
      setText(await f.text());
      const a = await api.analyzeCsv({ params: { budgetId }, file: f });
      setAnalysis(a);
      const m = initialMapping(a);
      setMapping(m);
      setSplit(Boolean(m.columns.debit || m.columns.credit));
      if (a.preset) setInfo(`Recognised the "${a.preset.name}" format.`);
    } catch (e) {
      setError(msg(e));
    }
  }

  const parsed = useMemo(
    () => (mapping ? csvMappingSchema.safeParse(mapping) : undefined),
    [mapping],
  );
  const preview = useMemo(() => {
    if (!parsed?.success || !text) return undefined;
    return mapCsv(text, parsed.data, currencyExponent(currency));
  }, [parsed, text, currency]);

  const update = (patch: Partial<CsvMapping>) =>
    setMapping(m => (m ? { ...m, ...patch } : m));
  const setCol = (key: keyof CsvMapping["columns"], value: string) =>
    setMapping(m =>
      m
        ? {
            ...m,
            columns: { ...m.columns, [key]: value === "" ? null : value },
          }
        : m,
    );
  const colOptions = !analysis
    ? []
    : mapping?.hasHeader === false
      ? Array.from(
          { length: analysis.sample[0]?.length ?? analysis.headers.length },
          (_, i) => String(i + 1),
        )
      : analysis.headers;

  const columnSelect = (label: string, key: keyof CsvMapping["columns"]) => (
    <Field label={label}>
      <Select
        aria-label={label}
        value={mapping?.columns[key] ?? ""}
        onChange={e => setCol(key, e.target.value)}
      >
        <option value="">(none)</option>
        {colOptions.map(h => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </Select>
    </Field>
  );

  function applyPreset(id: string) {
    const p = presets.data?.items.find(x => x.id === id);
    if (p) setMapping(p.mapping);
    if (p)
      setSplit(Boolean(p.mapping.columns.debit || p.mapping.columns.credit));
  }

  function toggleSplit(on: boolean) {
    setSplit(on);
    setMapping(m =>
      m
        ? {
            ...m,
            columns: on
              ? {
                  date: m.columns.date,
                  name: m.columns.name,
                  amount: null,
                  debit: "",
                  credit: "",
                }
              : { date: m.columns.date, name: m.columns.name, amount: "" },
          }
        : m,
    );
  }

  async function savePreset() {
    if (!parsed?.success || !presetName.trim()) return;
    setError(undefined);
    try {
      await api.createImportPreset({
        params: { budgetId },
        body: { name: presetName.trim(), mapping: parsed.data },
      });
      setInfo(`Saved the preset "${presetName.trim()}".`);
      setPresetName("");
      presets.reload();
    } catch (e) {
      setError(msg(e));
    }
  }

  async function stage() {
    if (!file || !parsed?.success) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.stageCsv({
        params: { budgetId },
        file,
        fields: {
          mapping: JSON.stringify(parsed.data),
          label: file.name,
          ...(accountId ? { accountId } : {}),
        },
      });
      setResult(r);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!canWrite)
    return (
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">Import</h1>
        <p className="text-sm text-muted-foreground">
          Viewers cannot import. Ask an owner or editor.
        </p>
      </section>
    );

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Import</h1>
      <p className="text-sm text-muted-foreground">
        Upload a CSV from your bank. Rows go to the review queue first; nothing
        is added to your transactions until you accept it.
      </p>
      <Field label="CSV file">
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          disabled={!online}
          onChange={e => void pick(e.target.files?.[0])}
        />
      </Field>
      {activeAccounts.length > 1 ? (
        <Field label="Into account">
          <Select
            aria-label="Into account"
            value={accountId}
            onChange={e => setAccountId(e.target.value)}
          >
            {activeAccounts.map(a => (
              <option key={a.id} value={a.isDefault ? "" : a.id}>
                {a.name}
                {a.isDefault ? " (default)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {info ? <p className="text-sm text-muted-foreground">{info}</p> : null}

      {analysis && mapping ? (
        <Card className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">
            Map columns ({analysis.rowCount} rows)
          </h2>
          <Field label="Preset">
            <Select
              aria-label="Preset"
              defaultValue=""
              onChange={e => applyPreset(e.target.value)}
            >
              <option value="">Custom mapping</option>
              {presets.data?.items.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.builtIn ? " (built in)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={mapping.hasHeader}
                onChange={e => update({ hasHeader: e.target.checked })}
              />
              First row is a header
            </label>
            <Field label="Delimiter">
              <Select
                aria-label="Delimiter"
                value={mapping.delimiter}
                onChange={e =>
                  update({
                    delimiter: e.target.value as CsvMapping["delimiter"],
                  })
                }
              >
                {DELIMITERS.map(d => (
                  <option key={d} value={d}>
                    {d === "\t" ? "Tab" : d}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date format">
              <Select
                aria-label="Date format"
                value={mapping.dateFormat}
                onChange={e =>
                  update({
                    dateFormat: e.target.value as CsvMapping["dateFormat"],
                  })
                }
              >
                {DATE_FORMATS.map(f => (
                  <option key={f} value={f}>
                    {f === "auto" ? "Detect automatically" : f}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {columnSelect("Date column", "date")}
            {columnSelect("Name column", "name")}
            {split ? (
              <>
                {columnSelect("Debit column", "debit")}
                {columnSelect("Credit column", "credit")}
              </>
            ) : (
              columnSelect("Amount column", "amount")
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={split}
              onChange={e => toggleSplit(e.target.checked)}
            />
            Separate debit and credit columns
          </label>
          {!split ? (
            <Field label="Amount sign">
              <Select
                aria-label="Amount sign"
                value={mapping.amountSign}
                onChange={e =>
                  update({
                    amountSign: e.target.value as CsvMapping["amountSign"],
                  })
                }
              >
                <option value="negative_is_expense">
                  Negative amounts are expenses
                </option>
                <option value="positive_is_expense">
                  Positive amounts are expenses
                </option>
              </Select>
            </Field>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={mapping.importIncome}
              onChange={e => update({ importIncome: e.target.checked })}
            />
            Import income too
          </label>

          <div data-testid="csv-preview" className="flex flex-col gap-1">
            <h3 className="font-medium">Preview</h3>
            {!parsed?.success ? (
              <p className="text-sm text-muted-foreground">
                {parsed?.error.issues[0]?.message ?? "Finish the mapping."}
              </p>
            ) : preview?.ok === false ? (
              <ul className="text-sm text-red-600">
                {preview.issues.slice(0, 5).map((i, n) => (
                  <li key={n}>{i.message}</li>
                ))}
              </ul>
            ) : preview ? (
              <>
                <ul className="text-sm">
                  {preview.rows.slice(0, 5).map(r => (
                    <li key={r.row} className="flex gap-3">
                      <span>{r.date}</span>
                      <span className="flex-1 truncate">{r.name}</span>
                      <span>
                        {r.type === "expense" ? "-" : "+"}
                        {formatMoney(r.amountCents, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
                {preview.issues.length > 0 ? (
                  <p className="text-sm text-amber-700">
                    {preview.issues.length} row(s) will be skipped or flagged.
                  </p>
                ) : null}
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <Button
              disabled={!parsed?.success || busy || !online}
              onClick={() => void stage()}
            >
              {busy ? "Importing…" : "Send to review"}
            </Button>
            <div className="flex items-end gap-2">
              <Input
                aria-label="Preset name"
                placeholder="Save as preset…"
                value={presetName}
                onChange={e => setPresetName(e.target.value)}
              />
              <Button
                variant="ghost"
                disabled={!parsed?.success || !presetName.trim()}
                onClick={() => void savePreset()}
              >
                Save preset
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {result ? (
        <Card data-testid="import-result" className="flex flex-col gap-2">
          <p>
            {result.staged} row(s) are waiting for review
            {result.duplicates > 0
              ? `, ${result.duplicates} look like duplicates`
              : ""}
            {result.skippedExact > 0
              ? `, ${result.skippedExact} already imported and skipped`
              : ""}
            .
          </p>
          <Link href={`/b/${budgetId}/review`} className="underline">
            Go to review
          </Link>
        </Card>
      ) : null}
    </section>
  );
}
