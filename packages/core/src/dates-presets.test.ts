import { describe, expect, it } from "vitest";
import {
  bucketKeys,
  monthOverlaps,
  previousPeriod,
  previousYear,
  resolveRange,
  weekStart,
} from "./dates";

const r = (preset: string, today: string, earliest?: string) =>
  resolveRange({ preset }, today, earliest);

describe("M6-U-2 date presets", () => {
  it("resolves inclusive ranges for a fixed today", () => {
    const today = "2026-11-14"; // a Saturday
    expect(r("today", today)).toEqual({ from: today, to: today });
    expect(r("this_week", today)).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    });
    expect(r("this_month", today)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(r("this_year", today)).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(r("last_7_days", today)).toEqual({ from: "2026-11-08", to: today });
    expect(r("last_30_days", today)).toEqual({ from: "2026-10-16", to: today });
    expect(r("last_90_days", today)).toEqual({ from: "2026-08-17", to: today });
    expect(r("last_month", today)).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(r("last_year", today)).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
    });
    expect(r("all_time", today, "2024-03-09")).toEqual({
      from: "2024-03-09",
      to: today,
    });
    expect(r("all_time", today)).toEqual({ from: today, to: today });
  });

  it("handles month and year boundaries", () => {
    expect(r("last_month", "2026-01-15")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(r("this_month", "2026-12-31")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(r("last_7_days", "2026-01-03")).toEqual({
      from: "2025-12-28",
      to: "2026-01-03",
    });
    expect(r("this_week", "2026-01-01")).toEqual({
      from: "2025-12-29",
      to: "2026-01-04",
    });
    expect(r("this_week", "2026-11-09")).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    }); // Monday itself
    expect(r("this_week", "2026-11-15")).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    }); // Sunday
  });

  it("handles a leap day", () => {
    expect(r("this_month", "2028-02-10")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(r("last_month", "2028-03-01")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(r("last_30_days", "2028-03-01")).toEqual({
      from: "2028-02-01",
      to: "2028-03-01",
    });
    expect(r("last_year", "2029-06-01")).toEqual({
      from: "2028-01-01",
      to: "2028-12-31",
    });
    expect(previousYear({ from: "2028-02-29", to: "2028-03-31" })).toEqual({
      from: "2027-02-28",
      to: "2027-03-31",
    });
  });

  it("previous period is the immediately preceding range of equal length", () => {
    expect(previousPeriod({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      from: "2026-10-02",
      to: "2026-10-31",
    });
    expect(previousPeriod({ from: "2026-03-01", to: "2026-03-01" })).toEqual({
      from: "2026-02-28",
      to: "2026-02-28",
    });
  });

  it("does not depend on the process time zone", () => {
    // The package test script also runs this file under TZ=Pacific/Kiritimati and Pago_Pago.
    expect(r("today", "2026-03-08")).toEqual({
      from: "2026-03-08",
      to: "2026-03-08",
    });
    expect(weekStart("2026-03-08")).toBe("2026-03-02");
  });

  it("buckets and month overlaps", () => {
    expect(bucketKeys("month", "2026-10-15", "2026-12-02")).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(bucketKeys("week", "2026-11-04", "2026-11-17")).toEqual([
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
    ]);
    expect(bucketKeys("year", "2025-05-05", "2026-01-01")).toEqual([
      "2025",
      "2026",
    ]);
    expect(monthOverlaps("2026-10-16", "2026-11-15")).toEqual([
      ["2026-10", 16, 31],
      ["2026-11", 15, 30],
    ]);
  });
});
