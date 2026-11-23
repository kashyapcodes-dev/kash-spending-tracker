/**
 * Built-in CSV presets. These are data, not code: a preset names the columns to read.
 * Detection picks the first preset whose columns are all present (case-insensitive).
 * M5 adds user-defined presets on the same shape.
 */
export interface CsvPreset {
  id: string;
  label: string;
  /** Header of the column holding the payee or description. */
  name: string;
  date: string;
  /** Column whose positive values are expenses. */
  expense: string;
  /** Column of money coming in, if the file has one. Rows with a value here are skipped with a warning. */
  credit?: string;
}

export const BUILT_IN_PRESETS: readonly CsvPreset[] = [
  {
    id: "debit-credit",
    label: "Debit and credit columns",
    name: "Description",
    date: "Transaction Date",
    expense: "Debit",
    credit: "Credit",
  },
  {
    id: "single-amount",
    label: "Single amount column",
    name: "Description",
    date: "Date",
    expense: "Amount",
  },
  {
    id: "withdrawals-deposits",
    label: "Withdrawals and deposits",
    name: "Description",
    date: "Date",
    expense: "Withdrawals",
    credit: "Deposits",
  },
];

const norm = (s: string) => s.trim().toLowerCase();

export function detectPreset(headers: readonly string[]): CsvPreset | null {
  const present = new Set(headers.map(norm));
  return (
    BUILT_IN_PRESETS.find(p =>
      [p.name, p.date, p.expense, p.credit].every(
        col => col === undefined || present.has(norm(col)),
      ),
    ) ?? null
  );
}

export function columnIndex(
  headers: readonly string[],
  column: string,
): number {
  return headers.findIndex(h => norm(h) === norm(column));
}
