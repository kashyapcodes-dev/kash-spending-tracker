import { describe, expect, it } from "vitest";
import { ROLE_RANK, roleAtLeast } from "./index";

describe("M1-U-5 role comparison", () => {
  it("orders viewer < editor < owner", () => {
    expect(ROLE_RANK.viewer).toBeLessThan(ROLE_RANK.editor);
    expect(ROLE_RANK.editor).toBeLessThan(ROLE_RANK.owner);
  });

  it.each([
    ["viewer", "viewer", true],
    ["viewer", "editor", false],
    ["viewer", "owner", false],
    ["editor", "viewer", true],
    ["editor", "editor", true],
    ["editor", "owner", false],
    ["owner", "viewer", true],
    ["owner", "editor", true],
    ["owner", "owner", true],
  ] as const)("%s needs %s -> %s", (role, min, allowed) => {
    expect(roleAtLeast(role, min)).toBe(allowed);
  });
});
