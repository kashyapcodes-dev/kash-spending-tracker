import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { detectPreset } from "./presets";
import { previewCsv } from "./preview";

const known = [{ name: "Trader Joes", categoryId: "cat-food" }];
const active = new Set(["cat-food"]);

describe("parseCsv", () => {
  it("handles quotes, commas, escaped quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
    ]);
  });
});

describe("detectPreset", () => {
  it("picks the first preset whose columns are all present, case-insensitively", () => {
    expect(
      detectPreset(["description", "TRANSACTION DATE", "debit", "credit"])?.id,
    ).toBe("debit-credit");
    expect(detectPreset(["Description", "Date", "Amount"])?.id).toBe(
      "single-amount",
    );
    expect(
      detectPreset(["Description", "Date", "Withdrawals", "Deposits"])?.id,
    ).toBe("withdrawals-deposits");
    expect(detectPreset(["Payee", "When", "How much"])).toBeNull();
  });
});

describe("M1-API-9 (core part) previewCsv", () => {
  it("debit-credit: skips credits, suggests categories", () => {
    const csv = [
      "Description,Transaction Date,Debit,Credit",
      "TRADER JOES #123,11/05/2026,$45.10,",
      "Paycheck,11/06/2026,,2000.00",
      "Coffee,11/07/26,3.50,",
    ].join("\n");
    const r = previewCsv(csv, known, active);
    expect(r).toMatchObject({ ok: true, preset: "debit-credit" });
    if (!r.ok) throw new Error("unreachable");
    expect(r.candidates).toEqual([
      {
        name: "TRADER JOES #123",
        amountCents: 4510,
        date: "2026-11-05",
        suggestedCategoryId: "cat-food",
      },
      {
        name: "Coffee",
        amountCents: 350,
        date: "2026-11-07",
        suggestedCategoryId: null,
      },
    ]);
    expect(r.issues).toEqual([
      {
        level: "warning",
        row: 3,
        name: "Paycheck",
        field: "Credit",
        message: expect.stringContaining("Skipped"),
      },
    ]);
  });

  it("single-amount: skips non-positive amounts and reports invalid rows", () => {
    const csv = [
      "Description,Date,Amount",
      "Refund,2026-11-01,-12.00",
      ",2026-11-02,5.00",
      "Lunch,2026-11-03,abc",
      "Tea,2026-02-30,2.00",
      "Ok,2026-11-04,1.00",
    ].join("\n");
    const r = previewCsv(csv, [], new Set());
    if (!r.ok) throw new Error("unreachable");
    expect(r.candidates.map(c => c.name)).toEqual(["Ok"]);
    expect(r.issues.map(i => [i.row, i.level, i.field])).toEqual([
      [2, "warning", "Amount"],
      [3, "error", "Description"],
      [4, "error", "Amount"],
      [5, "error", "Date"],
    ]);
  });

  it("withdrawals-deposits: skips deposits", () => {
    const csv = [
      "Description,Date,Withdrawals,Deposits",
      "Rent,11/01/2026,1200.00,",
      "Interest,11/02/2026,,0.45",
    ].join("\n");
    const r = previewCsv(csv, [], new Set());
    if (!r.ok) throw new Error("unreachable");
    expect(r.candidates).toHaveLength(1);
    expect(r.issues).toHaveLength(1);
  });

  it("rejects unknown columns and files with no usable rows", () => {
    expect(previewCsv("Payee,When\nx,y", [], new Set())).toMatchObject({
      ok: false,
      reason: "unknown_columns",
    });
    expect(
      previewCsv("Description,Date,Amount\nx,bad,1", [], new Set()),
    ).toMatchObject({ ok: false, reason: "no_rows" });
  });
});
