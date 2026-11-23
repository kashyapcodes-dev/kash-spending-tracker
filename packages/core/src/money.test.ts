import { describe, expect, it } from "vitest";
import { currencyExponent, parseMoney, roundDiv } from "./money";

describe("M1-U-1 parseMoney", () => {
  it.each([
    ["12.50", 1250],
    ["$1,234.56", 123456],
    ["(5.00)", -500],
    ["-3", -300],
    ["0.1", 10],
    ["1.005", null],
    ["", null],
    ["abc", null],
    ["  $ 7 ", 700],
    [".5", 50],
    ["12.500", 1250],
    ["-", null],
    ["1.2.3", null],
    ["99999999999999999999", null],
  ])("parses %j as %j", (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it("is exact for values a float would get wrong", () => {
    expect(parseMoney("0.29")).toBe(29); // 0.29 * 100 === 28.999999999999996
    expect(parseMoney("1.15")).toBe(115);
    expect(parseMoney("19.99")).toBe(1999);
  });

  it("uses the currency exponent", () => {
    expect(parseMoney("500", 0)).toBe(500);
    expect(parseMoney("1.5", 0)).toBeNull();
    expect(parseMoney("1.234", 3)).toBe(1234);
    expect(currencyExponent("USD")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
  });
});

describe("roundDiv", () => {
  it("rounds half away from zero", () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(-5, 2)).toBe(-3);
    expect(roundDiv(4, 3)).toBe(1);
    expect(roundDiv(10, 3)).toBe(3);
    expect(roundDiv(7, 0)).toBe(0);
    expect(roundDiv(0, 5)).toBe(0);
  });
});
