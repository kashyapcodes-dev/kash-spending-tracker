import { describe, expect, it } from "vitest";
import { healthDegradedSchema, healthResponseSchema } from "./health";

describe("health schemas", () => {
  it("still parses the M0 shape and the M2 shape", () => {
    expect(healthResponseSchema.parse({ status: "ok" })).toEqual({
      status: "ok",
    });
    expect(
      healthResponseSchema.parse({ status: "ok", db: "ok", version: "0.1.0" }),
    ).toMatchObject({ db: "ok" });
    expect(healthResponseSchema.safeParse({ status: 1 }).success).toBe(false);
    expect(
      healthDegradedSchema.parse({ status: "degraded", db: "down" }),
    ).toEqual({ status: "degraded", db: "down" });
  });
});
