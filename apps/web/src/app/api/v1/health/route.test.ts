import { describe, expect, it } from "vitest";
import { healthResponseSchema } from "@kash/contract";
import { GET } from "./route";

describe("M0-U-2 / M2 GET /api/v1/health", () => {
  it("returns 200 and a body that parses with the contract schema, including the database check", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(await res.json())).toMatchObject({
      status: "ok",
      db: "ok",
      version: expect.any(String),
    });
  });
});
