/** Fuzzy auto-categorisation against a budget's existing expenses. */

export interface KnownExpense {
  name: string;
  categoryId: string | null;
}

/** Lowercase, strip diacritics and punctuation, collapse spaces. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regex matching the tokens of `normalized` as whole words, in order, with anything between. */
export function buildTokenOrderRegex(normalized: string): RegExp | null {
  const tokens = normalized.split(" ").filter(Boolean);
  if (tokens.length === 0) return null;
  return new RegExp(`(?:^| )${tokens.map(escapeRe).join("(?: |.* )")}(?: |$)`);
}

/**
 * Suggest a category id for `name`: an exact normalised match first, otherwise the
 * longest existing name whose tokens appear in order in `name`. Only active categories
 * are suggested. `known` should be ordered most recent first.
 */
export function suggestCategory(
  name: string,
  known: readonly KnownExpense[],
  activeCategoryIds: ReadonlySet<string>,
): string | null {
  const target = normalizeForMatch(name);
  if (!target) return null;
  const usable = known.filter(
    k => k.categoryId !== null && activeCategoryIds.has(k.categoryId),
  );

  const exact = usable.find(k => normalizeForMatch(k.name) === target);
  if (exact) return exact.categoryId;

  let best: { len: number; categoryId: string } | null = null;
  for (const k of usable) {
    const norm = normalizeForMatch(k.name);
    const re = buildTokenOrderRegex(norm);
    if (re?.test(target) && (best === null || norm.length > best.len)) {
      best = { len: norm.length, categoryId: k.categoryId as string };
    }
  }
  return best?.categoryId ?? null;
}
