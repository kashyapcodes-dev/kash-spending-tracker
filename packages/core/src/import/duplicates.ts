import type { LedgerType } from "@kash/contract";
import { addDays } from "../dates";
import { buildTokenOrderRegex, normalizeForMatch } from "./categorize";

export const DUPLICATE_WINDOW_DAYS = 3;

export interface Comparable {
  id: string;
  /** A transfer never matches a bank row (see `stageRows` for transfer legs). */
  type: LedgerType;
  name: string;
  amountCents: number;
  date: string;
}

const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) /
  86_400_000;

/** Same normalised name, or the tokens of one appear in order in the other. */
export function namesMatch(a: string, b: string): boolean {
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  return Boolean(
    buildTokenOrderRegex(na)?.test(nb) || buildTokenOrderRegex(nb)?.test(na),
  );
}

/**
 * The likely duplicate of `row` among `existing` (M5): same type and amount, a date within
 * three days and a matching name. The closest date wins. A bank only knows money in or out, so an
 * existing refund counts as money in.
 */
export function findLikelyDuplicate<T extends Comparable>(
  row: Omit<Comparable, "id">,
  existing: readonly T[],
): T | null {
  let best: { item: T; gap: number } | null = null;
  for (const e of existing) {
    const type = e.type === "refund" ? "income" : e.type;
    if (type !== row.type || e.amountCents !== row.amountCents) continue;
    const gap = daysApart(e.date, row.date);
    if (gap > DUPLICATE_WINDOW_DAYS || !namesMatch(e.name, row.name)) continue;
    if (!best || gap < best.gap) best = { item: e, gap };
  }
  return best?.item ?? null;
}

export { addDays };
