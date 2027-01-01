import {
  dashboardTemplateSchema,
  type DashboardDocInput,
  type DashboardTemplate,
  type WidgetSpecInput,
} from "./widgets";

interface RawTemplate {
  id: DashboardTemplate["id"];
  name: string;
  description: string;
  doc: DashboardDocInput;
}

/**
 * Starting points for dashboards (ADR-0010 explains why they live here and not in packages/ui:
 * packages/core creates the default dashboard from `classic` and must not import UI code).
 * Widget ids are fixed so the templates are plain data; copies get fresh ids.
 */
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const month = { preset: "this_month" } as const;

const stat = (
  title: string,
  measure: "sum" | "count" | "avg" | "net",
  type: "expense" | "income" | undefined,
  display: WidgetSpecInput["display"] = {},
): WidgetSpecInput => ({
  version: 1,
  type: "stat",
  title,
  query: {
    version: 1,
    source: "transactions",
    filters: { ...(type ? { type } : {}) },
    groupBy: "none",
    measure,
  },
  display: { format: measure === "count" ? "number" : "currency", ...display },
});

const classic: RawTemplate = {
  id: "classic",
  name: "Classic",
  description: "Income, expenses, net, and where the money went.",
  doc: {
    version: 1,
    dateRange: month,
    widgets: [
      {
        id: id(1),
        layout: { x: 0, y: 0, w: 3, h: 2 },
        spec: stat("Income", "sum", "income"),
      },
      {
        id: id(2),
        layout: { x: 3, y: 0, w: 3, h: 2 },
        spec: stat("Expenses", "sum", "expense", { showPerDay: true }),
      },
      {
        id: id(3),
        layout: { x: 6, y: 0, w: 3, h: 2 },
        spec: stat("Expense count", "count", "expense"),
      },
      {
        id: id(4),
        layout: { x: 9, y: 0, w: 3, h: 2 },
        spec: stat("Net", "net", undefined),
      },
      {
        id: id(5),
        layout: { x: 0, y: 2, w: 6, h: 4 },
        spec: {
          version: 1,
          type: "pie",
          title: "Spending by category",
          query: {
            version: 1,
            source: "transactions",
            filters: { type: "expense" },
            groupBy: "category",
            measure: "sum",
          },
          display: { showLegend: true, maxItems: 8 },
        },
      },
      {
        id: id(6),
        layout: { x: 6, y: 2, w: 6, h: 4 },
        spec: {
          version: 1,
          type: "table",
          title: "Category totals",
          query: {
            version: 1,
            source: "transactions",
            filters: { type: "expense" },
            groupBy: "category",
            measure: "sum",
            sort: { by: "value", dir: "desc" },
          },
          display: {},
        },
      },
      {
        id: id(7),
        layout: { x: 0, y: 6, w: 12, h: 4 },
        spec: {
          version: 1,
          type: "table",
          title: "Recent expenses",
          query: {
            version: 1,
            source: "transactions",
            filters: { type: "expense" },
            groupBy: "none",
            measure: "rows",
            sort: { by: "date", dir: "desc" },
            limit: 10,
          },
          display: {},
        },
      },
    ],
  },
};

const monthlyTrends: RawTemplate = {
  id: "monthly-trends",
  name: "Monthly trends",
  description: "Spending by month and by category against the previous period.",
  doc: {
    version: 1,
    dateRange: month,
    widgets: [
      {
        id: id(11),
        layout: { x: 0, y: 0, w: 12, h: 4 },
        spec: {
          version: 1,
          type: "line",
          title: "Spending by month (this year)",
          query: {
            version: 1,
            source: "transactions",
            filters: { type: "expense", dateRange: { preset: "this_year" } },
            groupBy: "month",
            measure: "sum",
            dateRangeLocked: true,
          },
          display: {},
        },
      },
      {
        id: id(12),
        layout: { x: 0, y: 4, w: 12, h: 4 },
        spec: {
          version: 1,
          type: "bar",
          title: "By category vs previous period",
          query: {
            version: 1,
            source: "transactions",
            filters: { type: "expense" },
            groupBy: "category",
            measure: "sum",
            sort: { by: "value", dir: "desc" },
            compare: "previous_period",
          },
          display: { showCompare: true, orientation: "vertical" },
        },
      },
    ],
  },
};

const budgetCheck: RawTemplate = {
  id: "budget-check",
  name: "Budget check",
  description: "Monthly category targets against what you spent.",
  doc: {
    version: 1,
    dateRange: month,
    widgets: [
      {
        id: id(21),
        layout: { x: 0, y: 0, w: 6, h: 2 },
        spec: stat("Expenses", "sum", "expense", { showCompare: true }),
      },
      {
        id: id(22),
        layout: { x: 6, y: 0, w: 6, h: 2 },
        spec: stat("Income", "sum", "income", { showCompare: true }),
      },
      {
        id: id(23),
        layout: { x: 0, y: 2, w: 12, h: 5 },
        spec: {
          version: 1,
          type: "budget-vs-actual",
          title: "Budget vs actual",
          query: { version: 1, source: "category_targets", filters: {} },
          display: {},
        },
      },
    ],
  },
};

/** Parsed once at load: defaults are filled in and an invalid template fails immediately. */
export const dashboardTemplates: DashboardTemplate[] = [
  classic,
  monthlyTrends,
  budgetCheck,
].map(t => dashboardTemplateSchema.parse(t as unknown));

export const getTemplate = (templateId: string) =>
  dashboardTemplates.find(t => t.id === templateId);
