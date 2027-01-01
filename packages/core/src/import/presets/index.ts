/**
 * Built-in and community presets: one JSON file per preset in this folder, read-only and
 * available to every budget. To add one, see CONTRIBUTING.md.
 */
import { csvMappingSchema, type ImportPreset } from "@kash/contract";
import chaseCard from "./chase-card.json";
import capitalOne from "./capital-one.json";
import genericDebitCredit from "./generic-debit-credit.json";
import genericSingleAmount from "./generic-single-amount.json";
import withdrawalsDeposits from "./withdrawals-deposits.json";

const files: {
  id: string;
  name: string;
  institution: string | null;
  mapping: unknown;
}[] = [
  chaseCard,
  capitalOne,
  genericDebitCredit,
  genericSingleAmount,
  withdrawalsDeposits,
];

export const COMMUNITY_PRESETS: readonly ImportPreset[] = files.map(f => ({
  id: f.id,
  name: f.name,
  institution: f.institution,
  builtIn: true,
  mapping: csvMappingSchema.parse(f.mapping),
}));

const norm = (s: string) => s.trim().toLowerCase();

/** Every column a mapping reads, as header names. Empty without a header. */
function usedColumns(m: ImportPreset["mapping"]): string[] {
  return [
    m.columns.date,
    m.columns.name,
    m.columns.amount,
    m.columns.debit,
    m.columns.credit,
  ].filter((c): c is string => Boolean(c));
}

/** The first preset whose mapped columns are all present in `headers`. Specific ones come first. */
export function matchPreset(
  headers: readonly string[],
  presets: readonly ImportPreset[],
): ImportPreset | null {
  const present = new Set(headers.map(norm));
  return (
    presets.find(
      p =>
        p.mapping.hasHeader &&
        usedColumns(p.mapping).every(c => present.has(norm(c))),
    ) ?? null
  );
}
