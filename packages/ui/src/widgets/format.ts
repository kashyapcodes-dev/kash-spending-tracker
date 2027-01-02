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

/** Series colors: theme tokens, so charts switch with the theme without re-rendering. */
export const COLORS = Array.from(
  { length: 8 },
  (_, i) => `var(--chart-${i + 1})`,
);

export function daysInRange(r: { from: string; to: string }): number {
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return Math.round((ms(r.to) - ms(r.from)) / 86_400_000) + 1;
}
