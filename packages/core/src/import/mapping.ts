import { MAX_AMOUNT_CENTS, type CsvMapping } from "@kash/contract";
import { parseDateWithFormat } from "../dates";
import { parseMoney } from "../money";
import { parseCsv } from "./csv";
import type { ImportIssue } from "./preview";

export interface MappedRow {
  /** File row number (the header is row 1). */
  row: number;
  type: "expense" | "income";
  name: string;
  amountCents: number;
  date: string;
}

export type MapResult =
  | { ok: true; rows: MappedRow[]; issues: ImportIssue[] }
  | { ok: false; issues: ImportIssue[] };

const norm = (s: string) => s.trim().toLowerCase();

/** Resolve a mapped column (header text, or a 1-based number without a header) to an index. */
export function resolveColumn(
  mapping: CsvMapping,
  headers: readonly string[],
  column: string | null | undefined,
): number {
  if (!column) return -1;
  if (!mapping.hasHeader) {
    const n = Number(column);
    return Number.isInteger(n) && n >= 1 ? n - 1 : -1;
  }
  return headers.findIndex(h => norm(h) === norm(column));
}

/** Apply a mapping to CSV text. Writes nothing. Money is parsed to integer minor units. */
export function mapCsv(
  text: string,
  mapping: CsvMapping,
  exponent = 2,
): MapResult {
  const all = parseCsv(text, mapping.delimiter);
  const headers = mapping.hasHeader ? (all[0] ?? []) : [];
  const body = mapping.hasHeader ? all.slice(1) : all;
  const firstRow = mapping.hasHeader ? 2 : 1;

  const cols = {
    date: resolveColumn(mapping, headers, mapping.columns.date),
    name: resolveColumn(mapping, headers, mapping.columns.name),
    amount: resolveColumn(mapping, headers, mapping.columns.amount),
    debit: resolveColumn(mapping, headers, mapping.columns.debit),
    credit: resolveColumn(mapping, headers, mapping.columns.credit),
  };
  const missing: ImportIssue[] = [];
  for (const key of ["date", "name", "amount", "debit", "credit"] as const) {
    const wanted = mapping.columns[key];
    if (wanted && cols[key] === -1)
      missing.push({
        level: "error",
        row: 1,
        name: null,
        field: wanted,
        message: `Column "${wanted}" (${key}) was not found in the file`,
      });
  }
  if (missing.length > 0) return { ok: false, issues: missing };

  const rows: MappedRow[] = [];
  const issues: ImportIssue[] = [];
  body.forEach((cells, i) => {
    const row = firstRow + i;
    const name = (cells[cols.name] ?? "").trim();
    const issue = (
      level: ImportIssue["level"],
      field: string | null,
      message: string,
    ) => issues.push({ level, row, name: name || null, field, message });

    let type: "expense" | "income";
    let cents: number | null;
    if (cols.amount >= 0) {
      const raw = (cells[cols.amount] ?? "").trim();
      const v = parseMoney(raw, exponent);
      if (v === null)
        return void issue(
          "error",
          mapping.columns.amount ?? null,
          `Invalid amount "${raw}"`,
        );
      if (v === 0)
        return void issue(
          "warning",
          mapping.columns.amount ?? null,
          "Skipped: amount is zero",
        );
      const positive = v > 0;
      type =
        positive === (mapping.amountSign === "positive_is_expense")
          ? "expense"
          : "income";
      cents = Math.abs(v);
    } else {
      const debit = cols.debit >= 0 ? (cells[cols.debit] ?? "").trim() : "";
      const credit = cols.credit >= 0 ? (cells[cols.credit] ?? "").trim() : "";
      if (debit === "" && credit === "")
        return void issue("warning", null, "Skipped: no amount");
      const useDebit = debit !== "";
      const raw = useDebit ? debit : credit;
      const field =
        (useDebit ? mapping.columns.debit : mapping.columns.credit) ?? null;
      const v = parseMoney(raw, exponent);
      if (v === null)
        return void issue("error", field, `Invalid amount "${raw}"`);
      if (v === 0)
        return void issue("warning", field, "Skipped: amount is zero");
      type = useDebit ? "expense" : "income";
      cents = Math.abs(v);
    }
    if (type === "income" && !mapping.importIncome)
      return void issue(
        "warning",
        null,
        "Skipped: income (not importing income)",
      );
    if (!name) return void issue("error", mapping.columns.name, "Missing name");
    if (cents > MAX_AMOUNT_CENTS)
      return void issue("error", null, "Amount is too large");
    const rawDate = cells[cols.date] ?? "";
    const date = parseDateWithFormat(rawDate, mapping.dateFormat);
    if (!date)
      return void issue(
        "error",
        mapping.columns.date,
        `Invalid date "${rawDate}"`,
      );
    rows.push({ row, type, name, amountCents: cents, date });
  });
  return { ok: true, rows, issues };
}
