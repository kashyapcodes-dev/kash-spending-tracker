import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("shared tsconfig", () => {
  it("is strict with noUncheckedIndexedAccess", () => {
    const raw = readFileSync(
      new URL("../tsconfig.base.json", import.meta.url),
      "utf8",
    );
    const { compilerOptions } = JSON.parse(raw) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(compilerOptions.strict).toBe(true);
    expect(compilerOptions.noUncheckedIndexedAccess).toBe(true);
  });
});
