/**
 * Money is integer minor units (ADR-0002). Nothing here touches a float.
 */

/** Number of minor-unit digits for an ISO 4217 code (USD 2, JPY 0, KWD 3). */
export function currencyExponent(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/**
 * Parse what a person or a bank export writes into integer minor units.
 * Accepts `$`, thousands commas, spaces, parentheses (negative) and a leading minus.
 * Returns null for empty or malformed input, and for more decimal places than the
 * currency has (rejected, never rounded; trailing zeros are fine).
 */
export function parseMoney(input: string, exponent = 2): number | null {
  let s = input.replace(/[\s$,]/g, "");
  if (s === "") return null;
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m) return null;
  const whole = m[1] ?? "";
  let frac = m[2] ?? "";
  if (whole === "" && frac === "") return null;
  if (frac.length > exponent) {
    if (/[^0]/.test(frac.slice(exponent))) return null;
    frac = frac.slice(0, exponent);
  }
  const digits = (whole || "0") + frac.padEnd(exponent, "0");
  const value = Number(digits);
  if (!Number.isSafeInteger(value)) return null;
  return negative ? -value : value;
}

/** Integer division rounded to nearest, halves away from zero. `d` must be positive. */
export function roundDiv(n: number, d: number): number {
  if (d === 0) return 0;
  const abs = Math.abs(n);
  const q = Math.floor(abs / d);
  const r = abs - q * d;
  const rounded = r * 2 >= d ? q + 1 : q;
  return n < 0 ? -rounded : rounded;
}
