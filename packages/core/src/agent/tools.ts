/**
 * The agent's tool registry (M7). There is deliberately no tool that changes budget data:
 * `propose_change` stores a pending proposal and `create_widget` only previews. Every tool runs
 * through the services as the chatting user with the conversation's budget; no tool takes a
 * budget argument, and the strict schemas reject one if a model invents it.
 */
import { z } from "zod";
import {
  compareQuery,
  createProposalBody,
  dateStringSchema,
  ledgerQuery,
  LEDGER_RESULT_LABEL,
  queryBatchBody,
  uuidSchema,
  widgetSpecSchema,
  type Proposal,
  transactionTypeSchema,
} from "@kash/contract";
import type { Actor } from "../authz";
import type { Services } from "../services";
import type { proposalService } from "./proposals";

export interface ToolContext {
  actor: Actor;
  budgetId: string;
  origin: "chat" | "mcp";
  conversationId: string | null;
  services: Services;
  proposals: ReturnType<typeof proposalService>;
  /** The caller's calendar date, `YYYY-MM-DD`. */
  today: string;
}

export interface ToolOutput {
  /** JSON-serialisable data for the model. Never contains secrets. */
  data: unknown;
  /** A short human line for the chat, for example "Looked at 143 transactions". */
  summary: string;
  proposal?: Proposal;
  widget?: { spec: unknown; preview: unknown };
}

export interface AgentTool {
  name: string;
  description: string;
  kind: "read" | "propose" | "preview";
  input: z.ZodType;
  run(ctx: ToolContext, input: never): Promise<ToolOutput>;
}

function tool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  kind: AgentTool["kind"];
  input: S;
  run(ctx: ToolContext, input: z.output<S>): Promise<ToolOutput>;
}): AgentTool {
  return def as unknown as AgentTool;
}

const MAX_ROWS = 200;
const money = z.number().int();

export const AGENT_TOOLS: AgentTool[] = [
  tool({
    name: "list_categories",
    description:
      "List the budget's categories (kind income or expense) with transaction counts, activity and monthly targets. An income transaction needs an income category, an expense an expense category.",
    kind: "read",
    input: z.strictObject({}),
    async run(ctx) {
      const [cats, targets] = await Promise.all([
        ctx.services.categories.list(ctx.actor, ctx.budgetId, {}),
        ctx.services.targets.list(ctx.actor, ctx.budgetId),
      ]);
      const target = new Map(targets.map(t => [t.categoryId, t.amountCents]));
      return {
        data: {
          categories: cats.map(c => ({
            ...c,
            monthlyTargetCents: target.get(c.id) ?? null,
          })),
        },
        summary: `Looked at ${cats.length} categories`,
      };
    },
  }),

  tool({
    name: "list_accounts",
    description:
      'List the budget\'s accounts (where money sits: cash, checking, savings, credit) with current balances in integer cents. A negative balance on a credit account is money owed. Transfers between accounts are type "transfer" with accountId (from) and toAccountId (to), and are neither income nor expense.',
    kind: "read",
    input: z.strictObject({ asOf: dateStringSchema.optional() }),
    async run(ctx, i) {
      const list = await ctx.services.accounts.list(ctx.actor, ctx.budgetId, {
        ...(i.asOf && { asOf: i.asOf }),
      });
      return {
        data: {
          accounts: list.map(a => ({
            id: a.id,
            name: a.name,
            kind: a.kind,
            isDefault: a.isDefault,
            isActive: a.isActive,
            balanceCents: a.balanceCents,
            openingBalanceCents: a.openingBalanceCents,
            openingDate: a.openingDate,
          })),
        },
        summary: `Looked at ${list.length} ${list.length === 1 ? "account" : "accounts"}`,
      };
    },
  }),

  tool({
    name: "ledger_report",
    description:
      "The ledger for a date range: money in by income category, money out by expense category, net (income - expense, transfers excluded), whether that is a surplus or a deficit, and each account's balance at the start and end.",
    kind: "read",
    input: z.strictObject(ledgerQuery.shape),
    async run(ctx, i) {
      const r = await ctx.services.reports.ledger(ctx.actor, ctx.budgetId, i);
      return {
        data: r,
        summary: `Ledger ${i.from} to ${i.to}: ${LEDGER_RESULT_LABEL[r.result].toLowerCase()}`,
      };
    },
  }),

  tool({
    name: "query_transactions",
    description: `List transactions matching filters, newest first. Returns at most ${MAX_ROWS} rows plus the total count of matches. Amounts are integer cents.`,
    kind: "read",
    input: z.strictObject({
      type: transactionTypeSchema.optional(),
      accountId: uuidSchema.optional(),
      from: dateStringSchema.optional(),
      to: dateStringSchema.optional(),
      categoryId: z.union([uuidSchema, z.literal("none")]).optional(),
      text: z.string().max(200).optional(),
      minCents: money.min(0).optional(),
      maxCents: money.min(0).optional(),
    }),
    async run(ctx, i) {
      const rows: Awaited<
        ReturnType<Services["transactions"]["list"]>
      >["items"] = [];
      let cursor: string | undefined;
      let capped = false;
      for (let page = 0; page < 10; page++) {
        const r = await ctx.services.transactions.list(
          ctx.actor,
          ctx.budgetId,
          {
            limit: 200,
            ...(i.type && { type: i.type }),
            ...(i.from && { from: i.from }),
            ...(i.to && { to: i.to }),
            ...(i.categoryId && { categoryId: i.categoryId }),
            ...(i.accountId && { accountId: i.accountId }),
            ...(i.text && { q: i.text }),
            ...(cursor && { cursor }),
          } as never,
        );
        rows.push(
          ...r.items.filter(
            t =>
              (i.minCents === undefined || t.amountCents >= i.minCents) &&
              (i.maxCents === undefined || t.amountCents <= i.maxCents),
          ),
        );
        if (!r.nextCursor) break;
        cursor = r.nextCursor;
        if (page === 9) capped = true;
      }
      const shown = rows.slice(0, MAX_ROWS).map(t => ({
        id: t.id,
        type: t.type,
        name: t.name,
        amountCents: t.amountCents,
        date: t.date,
        categoryId: t.categoryId,
        accountId: t.accountId,
        toAccountId: t.toAccountId,
      }));
      return {
        data: {
          totalMatches: rows.length,
          totalIsLowerBound: capped,
          shown: shown.length,
          transactions: shown,
        },
        summary: `Looked at ${rows.length} transactions${i.from ? `, ${i.from}${i.to ? ` to ${i.to}` : ""}` : ""}`,
      };
    },
  }),

  tool({
    name: "run_query",
    description:
      "Run one or more widget queries (the Kash query DSL) and return series data. Use this for grouped totals, trends and comparisons.",
    kind: "read",
    input: queryBatchBody,
    async run(ctx, i) {
      const r = await ctx.services.widgets.query(ctx.actor, ctx.budgetId, {
        ...i,
        today: i.today ?? ctx.today,
      });
      return {
        data: r,
        summary: `Ran ${i.queries.length} ${i.queries.length === 1 ? "query" : "queries"}`,
      };
    },
  }),

  tool({
    name: "summarize_period",
    description:
      "Totals and per-category breakdown for a date range (income, expenses, net, surplus or deficit). Transfers are not counted.",
    kind: "read",
    input: z.strictObject({
      from: dateStringSchema,
      to: dateStringSchema,
      excludeCategoryIds: z.array(uuidSchema).max(50).optional(),
    }),
    async run(ctx, i) {
      const r = await ctx.services.reports.summary(ctx.actor, ctx.budgetId, {
        from: i.from,
        to: i.to,
        excludeCategoryIds: i.excludeCategoryIds ?? [],
      });
      return { data: r, summary: `Summarised ${i.from} to ${i.to}` };
    },
  }),

  tool({
    name: "compare_periods",
    description: "Compare two date ranges: totals and per-category changes.",
    kind: "read",
    input: z.strictObject(compareQuery.shape),
    async run(ctx, i) {
      const r = await ctx.services.reports.compare(ctx.actor, ctx.budgetId, i);
      return {
        data: r,
        summary: `Compared ${i.aFrom}..${i.aTo} with ${i.bFrom}..${i.bTo}`,
      };
    },
  }),

  tool({
    name: "list_staged_transactions",
    description:
      "The review queue: imported or bank-synced transactions waiting for a person to accept them.",
    kind: "read",
    input: z.strictObject({
      status: z.enum(["pending", "accepted", "dismissed"]).default("pending"),
    }),
    async run(ctx, i) {
      const r = await ctx.services.staging.list(ctx.actor, ctx.budgetId, {
        limit: MAX_ROWS,
        status: i.status,
      });
      return {
        data: {
          pendingCount: r.pendingCount,
          items: r.items.map(s => ({
            id: s.id,
            type: s.type,
            name: s.name,
            amountCents: s.amountCents,
            date: s.date,
            suggestedCategoryId: s.suggestedCategoryId,
            accountId: s.accountId,
            suggestedTransferAccountId: s.suggestedTransferAccountId,
            duplicateConfidence: s.duplicateConfidence,
            pendingAtBank: s.pendingAtBank,
          })),
        },
        summary: `Looked at ${r.items.length} staged transactions`,
      };
    },
  }),

  tool({
    name: "list_dashboards",
    description: "The user's dashboards and the titles of their widgets.",
    kind: "read",
    input: z.strictObject({}),
    async run(ctx) {
      const list = await ctx.services.dashboards.list(ctx.actor, ctx.budgetId);
      return {
        data: {
          dashboards: list.map(d => ({
            id: d.id,
            name: d.name,
            widgets: d.doc.widgets.map(w => w.spec.title),
          })),
        },
        summary: `Looked at ${list.length} dashboards`,
      };
    },
  }),

  tool({
    name: "propose_change",
    description:
      'Propose changes to the budget. Nothing changes until the user approves. Give a one-line summary and a list of operations; a new category can be referenced by later operations as {"$ref": <index of the category.create>}. Returns the proposal and a server-computed preview.',
    kind: "propose",
    input: createProposalBody,
    async run(ctx, i) {
      const proposal = await ctx.proposals.create(ctx.actor, ctx.budgetId, {
        summary: i.summary,
        operations: i.operations,
        origin: ctx.origin,
        conversationId: ctx.conversationId,
      });
      return {
        data: {
          proposalId: proposal.id,
          status: proposal.status,
          preview: proposal.preview,
          note: "Pending. The user must approve it in Kash.",
        },
        summary: `Proposed: ${proposal.summary}`,
        proposal,
      };
    },
  }),

  tool({
    name: "create_widget",
    description:
      "Validate a dashboard widget spec and preview its data. The widget is added to a dashboard only when the user clicks Add to dashboard.",
    kind: "preview",
    input: z.strictObject({ spec: widgetSpecSchema }),
    async run(ctx, i) {
      const r = await ctx.services.widgets.query(ctx.actor, ctx.budgetId, {
        queries: [i.spec.query],
        today: ctx.today,
      });
      const preview = r.results[0] ?? null;
      return {
        data: { spec: i.spec, preview },
        summary: `Built a ${i.spec.type} widget: ${i.spec.title}`,
        widget: { spec: i.spec, preview },
      };
    },
  }),
];

export const toolByName = (name: string) =>
  AGENT_TOOLS.find(t => t.name === name);

/** Tool definitions for a provider: JSON Schema from the same zod schemas the API uses. */
export const toolDefs = () =>
  AGENT_TOOLS.map(t => ({
    name: t.name,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, {
      io: "input",
      unrepresentable: "any",
    }) as Record<string, unknown>,
  }));
