import type { Display } from "@kash/contract";

/** Display only: amounts are integer minor units everywhere else. */
export function formatValue(
  value: number,
  unit: "cents" | "count",
  currency: string,
  format?: Display["format"],
): string {
  if (format === "percent") return `${value}%`;
  if (unit === "count" || format === "number")
    return new Intl.NumberFormat("en-US").format(value);
  const f = new Intl.NumberFormat("en-US", { style: "currency", currency });
  const digits = f.resolvedOptions().maximumFractionDigits ?? 2;
  return f.format(value / 10 ** digits);
}

export const COLORS = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#65a30d",
];

export function daysInRange(r: { from: string; to: string }): number {
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return Math.round((ms(r.to) - ms(r.from)) / 86_400_000) + 1;
}
