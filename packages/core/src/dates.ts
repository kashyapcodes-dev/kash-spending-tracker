/**
 * Calendar dates are `YYYY-MM-DD` strings (CLAUDE.md). All arithmetic here goes through
 * UTC day numbers, so the process time zone can never shift a day.
 */
import { isCalendarDate } from "@kash/contract";

const MS_PER_DAY = 86_400_000;

function toDayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** Inclusive day count of a range: `to - from + 1`. */
export function daysInclusive(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from) + 1;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export function formatDate(y: number, m: number, d: number): string | null {
  const s = `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
  return isCalendarDate(s) ? s : null;
}

/**
 * Parse a CSV date into `YYYY-MM-DD`. Accepts MM/dd/yyyy, M/d/yyyy, MM/dd/yy, M/d/yy,
 * yyyy-MM-dd, then an ISO timestamp (whose date part is taken as written).
 * Two-digit years mean 20yy.
 */
export function parseCsvDate(input: string): string | null {
  const s = input.trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return formatDate(Number(m[3]), Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s);
  if (m) return formatDate(2000 + Number(m[3]), Number(m[1]), Number(m[2]));
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return formatDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{4})-(\d{2})-(\d{2})[T ]/.exec(s);
  if (m) return formatDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

/**
 * Parse `input` with a pattern made of yyyy, yy, MM, M, dd, d and literal separators.
 * "auto" accepts the formats `parseCsvDate` knows. Returns `YYYY-MM-DD` or null.
 */
export function parseDateWithFormat(
  input: string,
  format: string,
): string | null {
  if (format === "auto") return parseCsvDate(input);
  const order: ("y" | "m" | "d")[] = [];
  let re = "^";
  for (const tok of format.match(/yyyy|yy|MM|M|dd|d|[^yMd]+/g) ?? []) {
    if (tok === "yyyy") {
      re += "(\\d{4})";
      order.push("y");
    } else if (tok === "yy") {
      re += "(\\d{2})";
      order.push("y");
    } else if (tok === "MM" || tok === "dd") {
      re += "(\\d{2})";
      order.push(tok === "MM" ? "m" : "d");
    } else if (tok === "M" || tok === "d") {
      re += "(\\d{1,2})";
      order.push(tok === "M" ? "m" : "d");
    } else re += tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  const m = new RegExp(`${re}$`).exec(input.trim());
  if (!m) return null;
  const v = { y: 0, m: 0, d: 0 };
  order.forEach((k, i) => (v[k] = Number(m[i + 1])));
  if (format.includes("yy") && !format.includes("yyyy")) v.y += 2000;
  return formatDate(v.y, v.m, v.d);
}

// ---------- ranges and presets (M6) ----------

function fromDayNumber(n: number): string {
  const d = new Date(n * MS_PER_DAY);
  return formatDate(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
  ) as string;
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(toDayNumber(date) + days);
}

const parts = (date: string) =>
  date.split("-").map(Number) as [number, number, number];

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `YYYY-MM-01` of the month `delta` months from the month of `date`. */
export function monthStart(date: string, delta = 0): string {
  const [y, m] = parts(date);
  const idx = y * 12 + (m - 1) + delta;
  return formatDate(Math.floor(idx / 12), (idx % 12) + 1, 1) as string;
}

export function monthEnd(date: string, delta = 0): string {
  const start = monthStart(date, delta);
  const [y, m] = parts(start);
  return formatDate(y, m, daysInMonth(y, m)) as string;
}

/** Monday of the week containing `date` (ISO weeks, as Postgres `date_trunc('week')`). */
export function weekStart(date: string): string {
  const dow = (toDayNumber(date) + 3) % 7; // 1970-01-01 was a Thursday; 0 = Monday
  return addDays(date, -dow);
}

export interface ResolvedRange {
  from: string;
  to: string;
}

/**
 * Resolve a preset or explicit range against a fixed `today`. `all_time` needs the budget's
 * own first transaction date, so the caller passes it as `earliest`.
 */
export function resolveRange(
  range: { preset: string } | { from: string; to: string },
  today: string,
  earliest?: string,
): ResolvedRange {
  if ("from" in range) return { from: range.from, to: range.to };
  const [y] = parts(today);
  switch (range.preset) {
    case "today":
      return { from: today, to: today };
    case "this_week": {
      const from = weekStart(today);
      return { from, to: addDays(from, 6) };
    }
    case "this_month":
      return { from: monthStart(today), to: monthEnd(today) };
    case "this_year":
      return {
        from: `${String(y).padStart(4, "0")}-01-01`,
        to: `${String(y).padStart(4, "0")}-12-31`,
      };
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_30_days":
      return { from: addDays(today, -29), to: today };
    case "last_90_days":
      return { from: addDays(today, -89), to: today };
    case "last_month":
      return { from: monthStart(today, -1), to: monthEnd(today, -1) };
    case "last_year":
      return {
        from: `${String(y - 1).padStart(4, "0")}-01-01`,
        to: `${String(y - 1).padStart(4, "0")}-12-31`,
      };
    case "all_time":
      return {
        from: earliest && earliest <= today ? earliest : today,
        to: today,
      };
    default:
      throw new Error(`unknown preset ${range.preset}`);
  }
}

/** Same date one year earlier; 29 February becomes 28 February. */
export function shiftYear(date: string, delta: number): string {
  const [y, m, d] = parts(date);
  const day = Math.min(d, daysInMonth(y + delta, m));
  return formatDate(y + delta, m, day) as string;
}

/** The range immediately before `range`, of the same length. */
export function previousPeriod(range: ResolvedRange): ResolvedRange {
  const n = daysInclusive(range.from, range.to);
  return { from: addDays(range.from, -n), to: addDays(range.from, -1) };
}

export function previousYear(range: ResolvedRange): ResolvedRange {
  return { from: shiftYear(range.from, -1), to: shiftYear(range.to, -1) };
}

/** Keys of every bucket between `from` and `to`, oldest first. */
export function bucketKeys(
  group: "day" | "week" | "month" | "year",
  from: string,
  to: string,
): string[] {
  const keys: string[] = [];
  if (group === "day") {
    for (let d = from; d <= to; d = addDays(d, 1)) keys.push(d);
  } else if (group === "week") {
    for (let d = weekStart(from); d <= to; d = addDays(d, 7)) keys.push(d);
  } else if (group === "month") {
    for (let d = monthStart(from); d <= to; d = monthStart(d, 1))
      keys.push(d.slice(0, 7));
  } else {
    const [y1] = parts(from);
    const [y2] = parts(to);
    for (let y = y1; y <= y2; y++) keys.push(String(y).padStart(4, "0"));
  }
  return keys;
}

/** How many days of `[from, to]` fall in each calendar month, as `[YYYY-MM, days, daysInMonth]`. */
export function monthOverlaps(
  from: string,
  to: string,
): [string, number, number][] {
  const out: [string, number, number][] = [];
  for (let m = monthStart(from); m <= to; m = monthStart(m, 1)) {
    const lo = m > from ? m : from;
    const hi = monthEnd(m) < to ? monthEnd(m) : to;
    const [y, mo] = parts(m);
    out.push([m.slice(0, 7), daysInclusive(lo, hi), daysInMonth(y, mo)]);
  }
  return out;
}
