import { describe, expect, it } from "vitest";
import { normalizeForMatch, suggestCategory } from "./import/categorize";

const GROC = "c-groceries";
const FUEL = "c-fuel";
const OLD = "c-inactive";
const active = new Set([GROC, FUEL]);
const known = [
  { name: "Whole Foods", categoryId: GROC },
  { name: "Whole Foods Market Downtown", categoryId: FUEL },
  { name: "Shell", categoryId: FUEL },
  { name: "Café Rouge", categoryId: OLD },
  { name: "Uncategorised thing", categoryId: null },
];

describe("M1-U-3 suggestCategory", () => {
  it("normalises punctuation, case and diacritics", () => {
    expect(normalizeForMatch("  Café  ROUGE!! #12 ")).toBe("cafe rouge 12");
  });

  it("matches an exact normalised name first", () => {
    expect(suggestCategory("WHOLE-FOODS", known, active)).toBe(GROC);
  });

  it("matches tokens in order inside a longer bank description", () => {
    expect(suggestCategory("SHELL OIL 5521 SEATTLE WA", known, active)).toBe(
      FUEL,
    );
  });

  it("does not match tokens out of order", () => {
    expect(suggestCategory("foods whole", known, active)).toBeNull();
  });

  it("prefers the longest matching existing name", () => {
    expect(
      suggestCategory("Whole Foods Market Downtown #4", known, active),
    ).toBe(FUEL);
  });

  it("matches whole words only", () => {
    expect(suggestCategory("Shellfish Shack", known, active)).toBeNull();
  });

  it("never suggests an inactive or missing category", () => {
    expect(suggestCategory("Cafe Rouge", known, active)).toBeNull();
    expect(suggestCategory("Uncategorised thing", known, active)).toBeNull();
  });

  it("returns null when nothing matches or the name is empty", () => {
    expect(suggestCategory("Totally New Place", known, active)).toBeNull();
    expect(suggestCategory("***", known, active)).toBeNull();
  });
});
