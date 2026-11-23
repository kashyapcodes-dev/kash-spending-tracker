import { describe, expect, it } from "vitest";
import {
  dashboardDocSchema,
  dashboardTemplates,
  defaultSpecs,
  widgetSpecSchema,
  WIDGET_TYPES,
  type WidgetSpecInput,
} from "./index";

const tx = (groupBy: string, measure: string, extra: object = {}) => ({
  source: "transactions",
  groupBy,
  measure,
  ...extra,
});
const spec = (type: string, query: object, extra: object = {}) => ({
  type,
  title: "T",
  query,
  ...extra,
});

describe("M6-U-1 widget spec schema", () => {
  it("parses one valid fixture per widget type", () => {
    for (const type of WIDGET_TYPES)
      expect(widgetSpecSchema.safeParse(defaultSpecs[type]).success, type).toBe(
        true,
      );
  });

  it("applies defaults for version, filters and display", () => {
    const s = widgetSpecSchema.parse(spec("stat", tx("none", "sum")));
    expect(s).toMatchObject({ version: 1, display: {} });
    expect((s.query as { filters: object }).filters).toEqual({});
  });

  const rejects: [string, object][] = [
    ["line with groupBy category", spec("line", tx("category", "sum"))],
    ["line with groupBy none", spec("line", tx("none", "sum"))],
    ["stat with a grouped query", spec("stat", tx("category", "sum"))],
    ["stat with measure rows", spec("stat", tx("none", "rows"))],
    ["pie with groupBy day", spec("pie", tx("day", "sum"))],
    ["pie with measure avg", spec("pie", tx("category", "avg"))],
    ["bar with groupBy none", spec("bar", tx("none", "sum"))],
    ["rows with a groupBy", spec("table", tx("category", "rows"))],
    [
      "rows sorted by value",
      spec("table", tx("none", "rows", { sort: { by: "value", dir: "asc" } })),
    ],
    [
      "sum sorted by date",
      spec("bar", tx("category", "sum", { sort: { by: "date", dir: "asc" } })),
    ],
    [
      "budget-vs-actual over transactions",
      spec("budget-vs-actual", tx("category", "sum")),
    ],
    ["stat over targets", spec("stat", { source: "category_targets" })],
    [
      "a budgetId in the query",
      spec(
        "stat",
        tx("none", "sum", { budgetId: "00000000-0000-4000-8000-000000000001" }),
      ),
    ],
    [
      "an unknown query field",
      spec("stat", tx("none", "sum", { hallucinated: 1 })),
    ],
    [
      "an unknown filter",
      spec("stat", tx("none", "sum", { filters: { sql: "1=1" } })),
    ],
    ["an unknown spec field", spec("stat", tx("none", "sum"), { html: "<b>" })],
    [
      "an unknown display field",
      spec("stat", tx("none", "sum"), { display: { css: "x" } }),
    ],
    ["an unknown type", spec("gauge", tx("none", "sum"))],
    [
      "a title over 80 chars",
      { ...spec("stat", tx("none", "sum")), title: "x".repeat(81) },
    ],
    ["an empty title", { ...spec("stat", tx("none", "sum")), title: "  " }],
    ["limit 501", spec("bar", tx("category", "sum", { limit: 501 }))],
    ["limit 0", spec("bar", tx("category", "sum", { limit: 0 }))],
    [
      "maxItems 51",
      spec("pie", tx("category", "sum"), { display: { maxItems: 51 } }),
    ],
    [
      "51 category ids",
      spec(
        "bar",
        tx("category", "sum", {
          filters: {
            categoryIds: Array.from(
              { length: 51 },
              (_, i) =>
                `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
            ),
          },
        }),
      ),
    ],
    [
      "a nameContains over 100 chars",
      spec(
        "bar",
        tx("category", "sum", { filters: { nameContains: "x".repeat(101) } }),
      ),
    ],
    [
      "a range with from after to",
      spec(
        "bar",
        tx("category", "sum", {
          filters: { dateRange: { from: "2026-02-01", to: "2026-01-01" } },
        }),
      ),
    ],
    [
      "an impossible date",
      spec(
        "bar",
        tx("category", "sum", {
          filters: { dateRange: { from: "2026-02-30", to: "2026-03-01" } },
        }),
      ),
    ],
  ];
  it.each(rejects)("rejects %s", (_name, input) => {
    expect(widgetSpecSchema.safeParse(input).success).toBe(false);
  });

  it("limits a dashboard to 40 widgets", () => {
    const widget = (n: number) => ({
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      layout: { x: 0, y: 0, w: 3, h: 2 },
      spec: defaultSpecs.stat as WidgetSpecInput,
    });
    const doc = (n: number) => ({
      version: 1,
      widgets: Array.from({ length: n }, (_, i) => widget(i + 1)),
    });
    expect(dashboardDocSchema.safeParse(doc(40)).success).toBe(true);
    expect(dashboardDocSchema.safeParse(doc(41)).success).toBe(false);
  });
});

describe("templates", () => {
  it("M6-U-6 every template is a valid DashboardDoc with unique widget ids", () => {
    expect(dashboardTemplates.map(t => t.id)).toEqual([
      "classic",
      "monthly-trends",
      "budget-check",
    ]);
    for (const t of dashboardTemplates) {
      expect(dashboardDocSchema.safeParse(t.doc).success, t.id).toBe(true);
      const ids = t.doc.widgets.map(w => w.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
