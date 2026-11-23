import { parseCsvDate } from "../dates";
import { parseMoney } from "../money";
import { MAX_AMOUNT_CENTS } from "@kash/contract";
import { parseCsv } from "./csv";
import { columnIndex, detectPreset } from "./presets";
import { suggestCategory, type KnownExpense } from "./categorize";

export interface ImportIssue {
  level: "error" | "warning";
  row: number;
  name: string | null;
  field: string | null;
  message: string;
}

export interface Candidate {
  name: string;
  amountCents: number;
  date: string;
  suggestedCategoryId: string | null;
}

export type PreviewResult =
  | { ok: true; preset: string; candidates: Candidate[]; issues: ImportIssue[] }
  | { ok: false; reason: "unknown_columns" | "no_rows"; issues: ImportIssue[] };

/**
 * Parse CSV text into candidate expenses. Writes nothing. Row numbers are file rows
 * (the header is row 1). Credits, deposits and non-positive amounts are skipped with a warning.
 */
export function previewCsv(
  text: string,
  known: readonly KnownExpense[],
  activeCategoryIds: ReadonlySet<string>,
  exponent = 2,
): PreviewResult {
  const rows = parseCsv(text);
  const headers = rows[0] ?? [];
  const preset = detectPreset(headers);
  if (!preset) return { ok: false, reason: "unknown_columns", issues: [] };

  const nameIdx = columnIndex(headers, preset.name);
  const dateIdx = columnIndex(headers, preset.date);
  const expenseIdx = columnIndex(headers, preset.expense);
  const creditIdx = preset.credit ? columnIndex(headers, preset.credit) : -1;

  const candidates: Candidate[] = [];
  const issues: ImportIssue[] = [];

  rows.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const name = (cells[nameIdx] ?? "").trim();
    const issue = (
      level: ImportIssue["level"],
      field: string | null,
      message: string,
    ) => issues.push({ level, row, name: name || null, field, message });

    const rawExpense = (cells[expenseIdx] ?? "").trim();
    const rawCredit = creditIdx >= 0 ? (cells[creditIdx] ?? "").trim() : "";

    // A credit-only row is money in, not an expense.
    if (rawExpense === "" && rawCredit !== "") {
      issue(
        "warning",
        preset.credit ?? null,
        "Skipped: credit or deposit, not an expense",
      );
      return;
    }
    if (!name) return void issue("error", preset.name, "Missing name");
    const cents = parseMoney(rawExpense, exponent);
    if (cents === null)
      return void issue(
        "error",
        preset.expense,
        `Invalid amount "${rawExpense}"`,
      );
    if (cents <= 0)
      return void issue(
        "warning",
        preset.expense,
        "Skipped: amount is not positive",
      );
    if (cents > MAX_AMOUNT_CENTS)
      return void issue("error", preset.expense, "Amount is too large");
    const date = parseCsvDate(cells[dateIdx] ?? "");
    if (!date)
      return void issue(
        "error",
        preset.date,
        `Invalid date "${cells[dateIdx] ?? ""}"`,
      );

    candidates.push({
      name,
      amountCents: cents,
      date,
      suggestedCategoryId: suggestCategory(name, known, activeCategoryIds),
    });
  });

  if (candidates.length === 0) return { ok: false, reason: "no_rows", issues };
  return { ok: true, preset: preset.id, candidates, issues };
}
