import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  WIDGET_TYPES,
  defaultSpecs,
  widgetSpecSchema,
  type QueryResult,
  type WidgetSpec,
} from "@kash/contract";
import { WidgetView } from "./frame";

const range = { from: "2026-11-01", to: "2026-11-30" };
const series = [
  { key: "a", label: "Groceries", value: 3500 },
  { key: "b", label: "Dining", value: 1800 },
];
const resultFor = (spec: WidgetSpec): QueryResult =>
  spec.type === "table" &&
  spec.query.source === "transactions" &&
  spec.query.measure === "rows"
    ? {
        series: [],
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            date: "2026-11-02",
            name: "Trader Joes",
            type: "expense",
            categoryId: null,
            category: null,
            accountId: "00000000-0000-4000-8000-0000000000aa",
            amountCents: 1000,
          },
        ],
        unit: "cents",
        range,
      }
    : spec.type === "budget-vs-actual"
      ? {
          series: [
            { ...series[0]!, target: 3000, remaining: -500 },
            series[1]!,
          ],
          unit: "cents",
          range,
        }
      : spec.type === "stat"
        ? {
            series: [{ key: "all", label: "Total", value: 6000 }],
            unit: "cents",
            range,
          }
        : { series, unit: "cents", range };
const parse = (type: (typeof WIDGET_TYPES)[number], patch: object = {}) =>
  widgetSpecSchema.parse({ ...defaultSpecs[type], ...patch });

describe("M6-U-7 renderers", () => {
  it.each(WIDGET_TYPES)("%s renders a fixture result", type => {
    const spec = parse(type);
    const html = renderToStaticMarkup(
      <WidgetView spec={spec} slot={resultFor(spec)} currency="USD" />,
    );
    expect(html).toContain(spec.title);
    expect(html).not.toContain("No data in this range");
  });

  it.each(WIDGET_TYPES.filter(t => t !== "stat"))(
    "%s shows the empty state for an empty series",
    type => {
      const spec = parse(type);
      const html = renderToStaticMarkup(
        <WidgetView
          spec={spec}
          slot={{ series: [], unit: "cents", range }}
          currency="USD"
        />,
      );
      expect(html).toContain("No data in this range");
    },
  );

  it("shows an inline error and a loading state", () => {
    const spec = parse("stat");
    expect(
      renderToStaticMarkup(
        <WidgetView
          spec={spec}
          slot={{ error: { message: "boom" } }}
          currency="USD"
        />,
      ),
    ).toContain("boom");
    expect(
      renderToStaticMarkup(
        <WidgetView spec={spec} slot={undefined} currency="USD" />,
      ),
    ).toContain("Loading");
  });

  it("renders a title containing <script> as text", () => {
    const spec = parse("stat", { title: "<script>alert(1)</script>" });
    const html = renderToStaticMarkup(
      <WidgetView spec={spec} slot={resultFor(spec)} currency="USD" />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("formats money and a per-day hint", () => {
    const spec = parse("stat", {
      display: { format: "currency", showPerDay: true },
    });
    const html = renderToStaticMarkup(
      <WidgetView spec={spec} slot={resultFor(spec)} currency="USD" />,
    );
    expect(html).toContain("$60.00");
    expect(html).toContain("$2.00 per day");
  });

  it("M10 a net stat reads Surplus, Deficit or Break-even with colour", () => {
    const spec = parse("stat", {
      title: "Net",
      query: { source: "transactions", groupBy: "none", measure: "net" },
    });
    const render = (value: number) =>
      renderToStaticMarkup(
        <WidgetView
          spec={spec}
          slot={{
            series: [{ key: "all", label: "Total", value }],
            unit: "cents",
            range: { from: "2026-11-01", to: "2026-11-30" },
          }}
          currency="USD"
        />,
      );
    expect(render(12_345)).toContain("Surplus");
    expect(render(12_345)).toContain("text-success");
    expect(render(-500)).toContain("Deficit");
    expect(render(-500)).toContain("text-danger");
    expect(render(0)).toContain("Break-even");
    // Other measures carry no result label.
    expect(
      renderToStaticMarkup(
        <WidgetView
          spec={parse("stat")}
          slot={resultFor(parse("stat"))}
          currency="USD"
        />,
      ),
    ).not.toMatch(/Surplus|Deficit|Break-even/);
  });

  it("budget vs actual marks overspending and missing targets", () => {
    const spec = parse("budget-vs-actual");
    const html = renderToStaticMarkup(
      <WidgetView spec={spec} slot={resultFor(spec)} currency="USD" />,
    );
    expect(html).toContain("No target");
    expect(html).toContain("-$5.00");
  });
});

describe("M10 refunds and negative totals", () => {
  const html = (type: (typeof WIDGET_TYPES)[number], slot: QueryResult) =>
    renderToStaticMarkup(
      <WidgetView spec={parse(type)} slot={slot} currency="USD" />,
    );
  const refunded = [
    { key: "a", label: "Groceries", value: 3500 },
    { key: "t", label: "Travel", value: -400 },
  ];

  it("table rows show a refund as negative", () => {
    const rows = resultFor(parse("table"));
    const out = html("table", {
      ...rows,
      rows: rows.rows?.map(r => ({ ...r, type: "refund" as const })),
    });
    if (rows.rows) expect(out).toContain("-$10.00");
  });

  it.each(["pie", "bar"] as const)(
    "%s renders a negative and a zero category total",
    type => {
      for (const values of [refunded, [{ ...refunded[1]! }]]) {
        const out = html(type, {
          series: [...values, { key: "z", label: "Zero", value: 0 }],
          unit: "cents",
          range,
        });
        expect(out).toContain(parse(type).title);
        expect(out).not.toContain("NaN");
      }
    },
  );

  it("pie says so when no category has spending to slice", () => {
    expect(
      html("pie", { series: [refunded[1]!], unit: "cents", range }),
    ).toContain("Nothing to chart");
  });

  it("budget vs actual draws an empty bar for a negative actual", () => {
    const out = html("budget-vs-actual", {
      series: [{ ...refunded[1]!, target: 1000, remaining: 1400 }],
      unit: "cents",
      range,
    });
    expect(out).toContain("width:0%");
    expect(out).toContain("-$4.00");
  });
});
