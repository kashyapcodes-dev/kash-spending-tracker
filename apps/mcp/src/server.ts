/**
 * Kash MCP server (M7). A thin layer over `@kash/api-client`: it holds no database connection and
 * imports nothing from `core` or `db`, so the API's authorization is the only authorization. It
 * offers no way to approve a proposal; proposals wait in the web app.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  compareQuery,
  createProposalBody,
  dateStringSchema,
  ledgerQuery,
  queryBatchBody,
  uuidSchema,
  widgetSpecSchema,
  transactionTypeSchema,
} from "@kash/contract";
import { ApiError, type ApiClient } from "@kash/api-client";

const budgetId = uuidSchema.describe("The budget to use (see list_budgets).");

const ok = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});
const failure = (e: unknown) => ({
  isError: true,
  content: [
    {
      type: "text" as const,
      text:
        e instanceof ApiError
          ? `Kash API error ${e.status} (${e.code}): ${e.message}`
          : "The request failed.",
    },
  ],
});
async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (e) {
    return failure(e);
  }
}

export const MCP_TOOL_NAMES = [
  "list_budgets",
  "list_categories",
  "list_accounts",
  "ledger_report",
  "query_transactions",
  "run_query",
  "summarize_period",
  "compare_periods",
  "list_staged_transactions",
  "list_dashboards",
  "propose_change",
  "create_widget",
] as const;

export function createKashMcpServer(opts: {
  client: ApiClient;
  version?: string;
}): McpServer {
  const { client } = opts;
  const server = new McpServer({
    name: "kash",
    version: opts.version ?? "0.1.0",
  });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    "list_budgets",
    {
      description: "The budgets this token can use, with the caller's role.",
      annotations: readOnly,
    },
    () => run(() => client.listBudgets()),
  );

  server.registerTool(
    "list_categories",
    {
      description: "Categories with transaction counts and monthly targets.",
      inputSchema: z.object({ budgetId }),
      annotations: readOnly,
    },
    ({ budgetId }) =>
      run(async () => {
        const [cats, targets] = await Promise.all([
          client.listCategories({ params: { budgetId } }),
          client.listCategoryTargets({ params: { budgetId } }),
        ]);
        return { categories: cats.items, targets: targets.items };
      }),
  );

  server.registerTool(
    "list_accounts",
    {
      description:
        "Accounts in the budget (cash, checking, savings, credit) with balances in integer cents. A negative credit balance is money owed. Transfers between accounts are neither income nor expense.",
      inputSchema: z.object({ budgetId, asOf: dateStringSchema.optional() }),
      annotations: readOnly,
    },
    ({ budgetId, asOf }) =>
      run(() =>
        client.listAccounts({
          params: { budgetId },
          ...(asOf ? { query: { asOf } } : {}),
        }),
      ),
  );

  server.registerTool(
    "ledger_report",
    {
      description:
        "Money in by income category, money out by expense category, net with surplus or deficit, and account balances for a date range.",
      inputSchema: z.object({ budgetId, ...ledgerQuery.shape }),
      annotations: readOnly,
    },
    ({ budgetId, ...query }) =>
      run(() => client.reportLedger({ params: { budgetId }, query })),
  );

  server.registerTool(
    "query_transactions",
    {
      description:
        "List transactions newest first (max 200 per call; use the cursor for more). Amounts are integer cents.",
      inputSchema: z.object({
        budgetId,
        type: transactionTypeSchema.optional(),
        accountId: uuidSchema.optional(),
        from: dateStringSchema.optional(),
        to: dateStringSchema.optional(),
        categoryId: z.union([uuidSchema, z.literal("none")]).optional(),
        text: z.string().max(200).optional(),
        cursor: z.string().optional(),
      }),
      annotations: readOnly,
    },
    ({ budgetId, text, ...q }) =>
      run(() =>
        client.listTransactions({
          params: { budgetId },
          query: { limit: 200, ...q, ...(text ? { q: text } : {}) },
        }),
      ),
  );

  server.registerTool(
    "run_query",
    {
      description:
        "Run widget queries (the Kash query DSL) for grouped totals, trends and comparisons.",
      inputSchema: z.object({ budgetId, ...queryBatchBody.shape }),
      annotations: readOnly,
    },
    ({ budgetId, ...body }) =>
      run(() => client.queryWidgets({ params: { budgetId }, body })),
  );

  server.registerTool(
    "summarize_period",
    {
      description: "Totals and per-category breakdown for a date range.",
      inputSchema: z.object({
        budgetId,
        from: dateStringSchema,
        to: dateStringSchema,
      }),
      annotations: readOnly,
    },
    ({ budgetId, from, to }) =>
      run(() =>
        client.reportSummary({ params: { budgetId }, query: { from, to } }),
      ),
  );

  server.registerTool(
    "compare_periods",
    {
      description: "Compare two date ranges.",
      inputSchema: z.object({ budgetId, ...compareQuery.shape }),
      annotations: readOnly,
    },
    ({ budgetId, ...query }) =>
      run(() => client.reportCompare({ params: { budgetId }, query })),
  );

  server.registerTool(
    "list_staged_transactions",
    {
      description: "The review queue of imported or bank-synced transactions.",
      inputSchema: z.object({ budgetId }),
      annotations: readOnly,
    },
    ({ budgetId }) =>
      run(() =>
        client.listStaged({
          params: { budgetId },
          query: { status: "pending", limit: 200 },
        }),
      ),
  );

  server.registerTool(
    "list_dashboards",
    {
      description: "The token owner's dashboards and their widgets.",
      inputSchema: z.object({ budgetId }),
      annotations: readOnly,
    },
    ({ budgetId }) =>
      run(() => client.listDashboards({ params: { budgetId } })),
  );

  server.registerTool(
    "propose_change",
    {
      description:
        "Propose changes. Nothing is applied: the proposal waits in Kash for the user to approve or reject it in the web app. Needs a token with read_propose access.",
      inputSchema: z.object({ budgetId, ...createProposalBody.shape }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    ({ budgetId, ...body }) =>
      run(async () => ({
        note: "Pending. The user must approve it in Kash.",
        proposal: await client.createProposal({ params: { budgetId }, body }),
      })),
  );

  server.registerTool(
    "create_widget",
    {
      description:
        "Validate a dashboard widget spec and preview its data. The spec is returned for the user to add in the Kash web app; nothing is saved.",
      inputSchema: z.object({ budgetId, spec: widgetSpecSchema }),
      annotations: readOnly,
    },
    ({ budgetId, spec }) =>
      run(async () => {
        const check = await client.validateWidget({
          params: { budgetId },
          body: { spec },
        });
        if (!check.valid) return check;
        const preview = await client.queryWidgets({
          params: { budgetId },
          body: { queries: [spec.query] },
        });
        return { spec, preview: preview.results[0] ?? null };
      }),
  );

  return server;
}
