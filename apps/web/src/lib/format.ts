import { currencyExponent } from "@kash/core/money";

/** Display only: amounts are stored and sent as integer cents. */
export function formatMoney(cents: number, currency = "USD"): string {
  const exp = currencyExponent(currency);
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    cents / 10 ** exp,
  );
}

/** Format integer cents as the text a person would type into an amount box. */
export function centsToInput(cents: number, currency = "USD"): string {
  const exp = currencyExponent(currency);
  const s = String(Math.abs(cents)).padStart(exp + 1, "0");
  return exp === 0 ? s : `${s.slice(0, -exp)}.${s.slice(-exp)}`;
}

export function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function monthStartLocal(): string {
  return `${todayLocal().slice(0, 8)}01`;
}
