import { describe, expect, it } from "vitest";
import { healthResponseSchema } from "./index";

describe("M0-U-1 healthResponseSchema", () => {
  it("parses { status: 'ok' }", () => {
    expect(healthResponseSchema.parse({ status: "ok" })).toEqual({
      status: "ok",
    });
  });

  it("rejects { status: 1 }", () => {
    expect(healthResponseSchema.safeParse({ status: 1 }).success).toBe(false);
  });
});
