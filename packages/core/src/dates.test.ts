import { describe, expect, it } from "vitest";
import { daysInclusive, parseCsvDate } from "./dates";

describe("M1-U-2 parseCsvDate", () => {
  it.each([
    ["11/05/2026", "2026-11-05"],
    ["1/5/2026", "2026-01-05"],
    ["11/05/26", "2026-11-05"],
    ["1/5/26", "2026-01-05"],
    ["2026-11-05", "2026-11-05"],
    ["2026-11-05T23:59:59-11:00", "2026-11-05"],
    ["2026-11-05 00:00:00", "2026-11-05"],
    ["02/30/2026", null],
    ["2026-02-29", null],
    ["2028-02-29", "2028-02-29"],
    ["13/01/2026", null],
    ["garbage", null],
    ["", null],
  ])("parses %j as %j", (input, expected) => {
    expect(parseCsvDate(input)).toBe(expected);
  });
});

describe("daysInclusive", () => {
  it("counts both ends", () => {
    expect(daysInclusive("2026-11-01", "2026-11-01")).toBe(1);
    expect(daysInclusive("2026-11-01", "2026-11-11")).toBe(11);
    expect(daysInclusive("2026-02-01", "2026-03-01")).toBe(29);
    expect(daysInclusive("2028-02-01", "2028-03-01")).toBe(30);
  });
});
