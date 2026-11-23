import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { csvMappingSchema, type CsvMapping } from "@kash/contract";
import { detectDelimiter, parseCsv } from "./csv";
import { findLikelyDuplicate } from "./duplicates";
import { mapCsv } from "./mapping";
import { COMMUNITY_PRESETS, matchPreset } from "./presets/index";

const base = (over: Partial<CsvMapping> = {}): CsvMapping =>
  csvMappingSchema.parse({
    version: 1,
    hasHeader: true,
    delimiter: ",",
    columns: { date: "Date", name: "Name", amount: "Amt" },
    dateFormat: "auto",
    amountSign: "positive_is_expense",
    importIncome: true,
    ...over,
  });

describe("M5-U-1 mapping engine", () => {
  const csv =
    "Date,Name,Amt\n2026-11-02,Coffee,4.50\n2026-11-03,Refund,-2.00\n";
  it("positive_is_expense", () => {
    const r = mapCsv(csv, base());
    expect(r.ok && r.rows.map(x => [x.type, x.amountCents])).toEqual([
      ["expense", 450],
      ["income", 200],
    ]);
  });
  it("negative_is_expense", () => {
    const r = mapCsv(csv, base({ amountSign: "negative_is_expense" }));
    expect(r.ok && r.rows.map(x => x.type)).toEqual(["income", "expense"]);
  });
  it("skips income when importIncome is false, with a warning", () => {
    const r = mapCsv(csv, base({ importIncome: false }));
    expect(r.ok && r.rows).toHaveLength(1);
    expect(r.ok && r.issues[0]?.message).toMatch(/income/);
  });
  it("debit and credit columns", () => {
    const m = base({
      columns: { date: "Date", name: "Name", debit: "D", credit: "C" },
    });
    const r = mapCsv(
      "Date,Name,D,C\n2026-11-02,A,5.00,\n2026-11-03,B,,9.00\n2026-11-04,C,,\n",
      m,
    );
    expect(r.ok && r.rows.map(x => [x.type, x.amountCents])).toEqual([
      ["expense", 500],
      ["income", 900],
    ]);
    expect(r.ok && r.issues).toHaveLength(1);
  });
  it.each([
    ["MM/dd/yyyy", "11/02/2026"],
    ["dd/MM/yyyy", "02/11/2026"],
    ["M/d/yyyy", "11/2/2026"],
    ["yyyy-MM-dd", "2026-11-02"],
    ["dd.MM.yyyy", "02.11.2026"],
    ["MM/dd/yy", "11/02/26"],
    ["auto", "11/2/2026"],
  ] as const)("date format %s", (dateFormat, cell) => {
    const r = mapCsv(`Date,Name,Amt\n${cell},X,1.00\n`, base({ dateFormat }));
    expect(r.ok && r.rows[0]?.date).toBe("2026-11-02");
  });
  it("an impossible date is an issue", () => {
    const r = mapCsv(
      "Date,Name,Amt\n13/45/2026,X,1.00\n",
      base({ dateFormat: "MM/dd/yyyy" }),
    );
    expect(r.ok && r.rows).toHaveLength(0);
    expect(r.ok && r.issues[0]?.level).toBe("error");
  });
  it("a missing mapped column is a clear issue", () => {
    const r = mapCsv("Date,Name\n2026-11-02,X\n", base());
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.message).toContain('"Amt"');
  });
  it("without a header, columns are numbers", () => {
    const m = base({
      hasHeader: false,
      columns: { date: "1", name: "2", amount: "3" },
    });
    const r = mapCsv("2026-11-02,X,1.00\n", m);
    expect(r.ok && r.rows[0]?.amountCents).toBe(100);
  });
  it("rejects both amount and debit columns", () => {
    expect(
      csvMappingSchema.safeParse({
        ...base(),
        columns: { date: "a", name: "b", amount: "c", debit: "d" },
      }).success,
    ).toBe(false);
  });
});

describe("M5-U-2 presets", () => {
  it("every preset parses its own fixture", () => {
    for (const p of COMMUNITY_PRESETS) {
      const text = readFileSync(
        new URL(`./presets/fixtures/${p.id}.csv`, import.meta.url),
        "utf8",
      );
      const r = mapCsv(text, { ...p.mapping, importIncome: true });
      expect(r.ok, p.id).toBe(true);
      if (r.ok) {
        expect(r.rows.length, p.id).toBeGreaterThan(0);
        expect(r.rows[0], p.id).toMatchObject({
          name: expect.stringMatching(/trader/i),
          amountCents: 1250,
          date: "2026-11-02",
          type: "expense",
        });
      }
      const headers = parseCsv(text, p.mapping.delimiter)[0] ?? [];
      expect(
        matchPreset(headers, COMMUNITY_PRESETS)?.mapping.hasHeader,
        p.id,
      ).toBe(true);
    }
  });
  it("ids are unique", () => {
    expect(new Set(COMMUNITY_PRESETS.map(p => p.id)).size).toBe(
      COMMUNITY_PRESETS.length,
    );
  });
});

describe("M5-U-3 delimiter and header detection", () => {
  const rows = (d: string) =>
    `Date${d}Name${d}Amount\n2026-11-02${d}A${d}1.00\n2026-11-03${d}B${d}2.00\n`;
  it.each([",", ";", "\t", "|"] as const)("detects %j", d => {
    expect(detectDelimiter(rows(d))).toBe(d);
  });
  it("handles a byte-order mark", () => {
    expect(detectDelimiter(`\uFEFF${rows(";")}`)).toBe(";");
    expect(parseCsv(`\uFEFF${rows(";")}`, ";")[0]).toEqual([
      "Date",
      "Name",
      "Amount",
    ]);
  });
  it("commas inside quotes do not fool detection", () => {
    expect(detectDelimiter('Date;Name;Amount\n2026-11-02;"A, B";1.00\n')).toBe(
      ";",
    );
  });
});

describe("M5-U-4 likely duplicates", () => {
  const ex = [
    {
      id: "1",
      type: "expense" as const,
      name: "Trader Joes #123",
      amountCents: 1250,
      date: "2026-11-02",
    },
  ];
  const row = {
    type: "expense" as const,
    name: "TRADER JOES",
    amountCents: 1250,
    date: "2026-11-04",
  };
  it("matches same amount, near date, similar name", () => {
    expect(findLikelyDuplicate(row, ex)?.id).toBe("1");
    expect(findLikelyDuplicate({ ...row, date: "2026-11-05" }, ex)?.id).toBe(
      "1",
    );
  });
  it("not flagged at one cent off or four days apart", () => {
    expect(findLikelyDuplicate({ ...row, amountCents: 1251 }, ex)).toBeNull();
    expect(findLikelyDuplicate({ ...row, date: "2026-11-06" }, ex)).toBeNull();
  });
  it("not flagged for a different type or name", () => {
    expect(findLikelyDuplicate({ ...row, type: "income" }, ex)).toBeNull();
    expect(findLikelyDuplicate({ ...row, name: "Whole Foods" }, ex)).toBeNull();
  });
});
