import { conflict } from "../errors";

export const iso = (d: Date) => d.toISOString();

function pgCode(e: unknown): string | undefined {
  const obj = e as { code?: string; cause?: { code?: string } } | null;
  return obj?.code ?? obj?.cause?.code;
}

/** Postgres unique-violation (23505), which Drizzle may wrap in `cause`. */
export function isUniqueViolation(e: unknown): boolean {
  return pgCode(e) === "23505";
}

export function duplicate(what: string): never {
  throw conflict(`${what} already exists`);
}
