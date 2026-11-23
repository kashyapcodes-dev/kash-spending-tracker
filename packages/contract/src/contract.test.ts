import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_CENTS,
  amountCentsSchema,
  buildOpenApiDocument,
  dateStringSchema,
  endpoints,
  isCalendarDate,
} from "./index";

describe("amountCentsSchema (M1-API-4)", () => {
  it.each([1, 350, MAX_AMOUNT_CENTS])("accepts %d", n =>
    expect(amountCentsSchema.safeParse(n).success).toBe(true),
  );
  it.each([0, -1, 1.5, MAX_AMOUNT_CENTS + 1, "5", null, NaN])("rejects %j", n =>
    expect(amountCentsSchema.safeParse(n).success).toBe(false),
  );
});

describe("dateStringSchema", () => {
  it("accepts only real calendar dates", () => {
    expect(dateStringSchema.safeParse("2028-02-29").success).toBe(true);
    for (const bad of [
      "2026-02-29",
      "2026-04-31",
      "2026-00-10",
      "2026-1-1",
      "26-01-01",
      "2026-01-01T00:00:00Z",
    ]) {
      expect(isCalendarDate(bad)).toBe(false);
    }
  });
});

describe("endpoint registry", () => {
  it("has unique ids and method+path pairs", () => {
    expect(new Set(endpoints.map(e => e.id)).size).toBe(endpoints.length);
    expect(new Set(endpoints.map(e => `${e.method} ${e.path}`)).size).toBe(
      endpoints.length,
    );
  });

  it("every path param is declared in the params schema", () => {
    for (const e of endpoints) {
      const names = [...e.path.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
      const declared = "params" in e ? Object.keys(e.params.shape) : [];
      expect(declared.sort(), e.id).toEqual([...names].sort());
    }
  });

  it("every non-public endpoint documents its authz", () => {
    for (const e of endpoints)
      expect(e.authzNote.length, e.id).toBeGreaterThan(3);
  });
});

describe("OpenAPI document", () => {
  const doc = buildOpenApiDocument() as {
    openapi: string;
    paths: Record<
      string,
      Record<
        string,
        {
          security?: unknown[];
          parameters: { name: string; in: string; required: boolean }[];
        }
      >
    >;
  };

  it("is 3.1 and marks only public endpoints as unauthenticated", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths["/api/v1/health"]?.get?.security).toBeUndefined();
    expect(doc.paths["/api/v1/me"]?.get?.security).toEqual([
      { sessionCookie: [] },
    ]);
  });

  it("lists path and query parameters", () => {
    const params =
      doc.paths["/api/v1/budgets/{budgetId}/transactions"]?.get?.parameters ??
      [];
    expect(params.find(p => p.name === "budgetId")).toMatchObject({
      in: "path",
      required: true,
    });
    expect(params.find(p => p.name === "from")).toMatchObject({
      in: "query",
      required: false,
    });
    expect(params.find(p => p.name === "limit")).toMatchObject({ in: "query" });
  });
});
