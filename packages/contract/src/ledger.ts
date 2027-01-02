/**
 * Ledger rules (M10, ADR-0015). One definition of what counts as money in and out, shared by the
 * reports (`packages/core/src/reports`), the widget SQL path (`packages/core/src/widgets/query.ts`)
 * and the UI. Pure: no I/O, no dates through a time zone.
 */
import { z } from "zod";
import {
  budgetIdParams,
  dateStringSchema,
  type CategoryKind,
  MAX_AMOUNT_CENTS,
  uuidSchema,
} from "./common";

// ---------- rules ----------

/**
 * How each transaction type moves the budget's net. A transfer moves money between two of the
 * budget's own accounts, so it is neither income nor expense. A refund is money back (ADR-0019).
 */
export const FLOW_SIGN = {
  income: 1,
  expense: -1,
  transfer: 0,
  refund: 1,
} as const;
export type LedgerType = keyof typeof FLOW_SIGN;

/**
 * Sign of the balance change on a row's own account (`account_id`): a transfer leaves its source.
 * A transfer's destination (`to_account_id`) always changes by +amount.
 */
export const SOURCE_LEG_SIGN = {
  income: 1,
  expense: -1,
  transfer: -1,
  refund: 1,
} as const;

/** How each type changes spending: a refund takes back what an expense spent. */
export const SPEND_SIGN = {
  income: 0,
  expense: 1,
  transfer: 0,
  refund: -1,
} as const;

/** The kind of category a row of this type takes; `null` when it takes none (a transfer). */
export function categoryKindOf(type: LedgerType): CategoryKind | null {
  if (type === "transfer") return null;
  return type === "income" ? "income" : "expense";
}

export const LEDGER_RESULTS = ["surplus", "deficit", "even"] as const;
export const ledgerResultSchema = z.enum(LEDGER_RESULTS);
export type LedgerResult = z.infer<typeof ledgerResultSchema>;

/** Net above zero is a surplus, below zero a deficit, zero is break-even. */
export function ledgerResult(netCents: number): LedgerResult {
  if (netCents > 0) return "surplus";
  if (netCents < 0) return "deficit";
  return "even";
}

export const LEDGER_RESULT_LABEL: Record<LedgerResult, string> = {
  surplus: "Surplus",
  deficit: "Deficit",
  even: "Break-even",
};

export interface FlowTotals {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  result: LedgerResult;
}

/** Income, expense and net of a set of rows. Transfers are excluded. */
export function flowTotals(
  rows: Iterable<{ type: LedgerType; amountCents: number }>,
): FlowTotals {
  let incomeCents = 0;
  let expenseCents = 0;
  for (const r of rows) {
    if (r.type === "income") incomeCents += r.amountCents;
    expenseCents += SPEND_SIGN[r.type] * r.amountCents;
  }
  const netCents = incomeCents - expenseCents;
  return {
    incomeCents,
    expenseCents,
    netCents,
    result: ledgerResult(netCents),
  };
}

export interface LedgerRow {
  type: LedgerType;
  amountCents: number;
  date: string;
  accountId: string;
  toAccountId: string | null;
}

export interface Leg {
  accountId: string;
  date: string;
  deltaCents: number;
}

/**
 * The balance changes a row causes: income adds to its account, expense subtracts, a transfer
 * subtracts from the source and adds to the destination. The legs of all rows sum to the net.
 */
export function legsOf(r: LedgerRow): Leg[] {
  const source: Leg = {
    accountId: r.accountId,
    date: r.date,
    deltaCents: SOURCE_LEG_SIGN[r.type] * r.amountCents,
  };
  if (r.type !== "transfer") return [source];
  if (!r.toAccountId) return [];
  return [
    source,
    { accountId: r.toAccountId, date: r.date, deltaCents: r.amountCents },
  ];
}

/**
 * Balance of one account at the end of `asOf` (inclusive; omit for all rows): the opening balance
 * plus every leg into or out of the account dated on or after the opening date. Rows before the
 * opening date are already in the opening balance. A negative result is money owed (credit).
 */
export function accountBalance(
  account: { id: string; openingBalanceCents: number; openingDate: string },
  rows: Iterable<LedgerRow>,
  asOf?: string,
): number {
  let balance = account.openingBalanceCents;
  for (const r of rows)
    for (const leg of legsOf(r))
      if (
        leg.accountId === account.id &&
        leg.date >= account.openingDate &&
        (asOf === undefined || leg.date <= asOf)
      )
        balance += leg.deltaCents;
  return balance;
}

export interface ShapeInput {
  type: LedgerType;
  accountId?: string | null | undefined;
  toAccountId?: string | null | undefined;
  /** Any truthy value is a category (a proposal may use a `$ref`). */
  categoryId?: unknown;
}

/**
 * Structural rules for a transaction (M10-U-5): a transfer needs a destination that differs from
 * the source and has no category; other types have no destination.
 */
export function transactionShapeIssues(
  t: ShapeInput,
): { path: string[]; message: string }[] {
  const issues: { path: string[]; message: string }[] = [];
  if (t.type === "transfer") {
    if (!t.toAccountId)
      issues.push({
        path: ["toAccountId"],
        message: "A transfer needs a destination account",
      });
    else if (t.accountId && t.toAccountId === t.accountId)
      issues.push({
        path: ["toAccountId"],
        message: "A transfer must go to a different account",
      });
    if (t.categoryId)
      issues.push({
        path: ["categoryId"],
        message: "A transfer has no category",
      });
  } else if (t.toAccountId) {
    issues.push({
      path: ["toAccountId"],
      message: "Only a transfer has a destination account",
    });
  }
  return issues;
}

// ---------- accounts ----------

export const ACCOUNT_KINDS = ["cash", "checking", "savings", "credit"] as const;
export const accountKindSchema = z.enum(ACCOUNT_KINDS);
export type AccountKind = z.infer<typeof accountKindSchema>;
export const MAX_ACCOUNTS = 50;

/** Signed: an opening balance may be negative (a credit card that starts with a balance owed). */
export const signedCentsSchema = z
  .number()
  .int()
  .min(-MAX_AMOUNT_CENTS)
  .max(MAX_AMOUNT_CENTS)
  .meta({ description: "Signed amount in integer minor units (cents)." });

export const accountName = z.string().trim().min(1).max(100);

export const accountSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  kind: accountKindSchema,
  openingBalanceCents: z.number().int(),
  openingDate: dateStringSchema,
  isActive: z.boolean(),
  isDefault: z.boolean(),
  /** Opening balance plus every leg on or after the opening date (up to `asOf` when given). */
  balanceCents: z.number().int(),
  transactionCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Account = z.infer<typeof accountSchema>;
export const accountListSchema = z.object({ items: z.array(accountSchema) });

export const listAccountsQuery = z.object({
  /** Balance at the end of this date. Omit for every row. */
  asOf: dateStringSchema.optional(),
});

export const createAccountBody = z.strictObject({
  name: accountName,
  kind: accountKindSchema,
  openingBalanceCents: signedCentsSchema.default(0),
  openingDate: dateStringSchema,
  isDefault: z.boolean().optional(),
});
export type CreateAccountBody = z.infer<typeof createAccountBody>;

export const updateAccountBody = z
  .strictObject({
    name: accountName.optional(),
    kind: accountKindSchema.optional(),
    openingBalanceCents: signedCentsSchema.optional(),
    openingDate: dateStringSchema.optional(),
    isActive: z.boolean().optional(),
    /** Only `true`: make this the default. Choose another account to move the default away. */
    isDefault: z.literal(true).optional(),
  })
  .refine(v => Object.keys(v).length > 0, {
    message: "Provide at least one field",
  });
export type UpdateAccountBody = z.infer<typeof updateAccountBody>;

export const accountParams = budgetIdParams.extend({ accountId: uuidSchema });

// ---------- ledger report ----------

export const ledgerQuery = z.object({
  from: dateStringSchema,
  to: dateStringSchema,
});

const ledgerCategory = z.object({
  categoryId: uuidSchema.nullable(),
  name: z.string(),
  totalCents: z.number().int(),
  count: z.number().int(),
});

const ledgerSide = z.object({
  totalCents: z.number().int(),
  count: z.number().int(),
  categories: z.array(ledgerCategory),
});

export const ledgerAccountSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  kind: accountKindSchema,
  isActive: z.boolean(),
  isDefault: z.boolean(),
  /** Balance at the end of the day before `from`. */
  startBalanceCents: z.number().int(),
  /** Balance at the end of `to`. */
  endBalanceCents: z.number().int(),
  changeCents: z.number().int(),
  inCents: z.number().int(),
  outCents: z.number().int(),
});

export const ledgerResponse = z.object({
  range: z.object({
    from: dateStringSchema,
    to: dateStringSchema,
    days: z.number().int(),
  }),
  income: ledgerSide,
  expense: ledgerSide,
  netCents: z.number().int(),
  result: ledgerResultSchema,
  transfers: z.object({
    count: z.number().int(),
    totalCents: z.number().int(),
  }),
  accounts: z.array(ledgerAccountSchema),
  /**
   * Net of rows in the range dated before their account's opening date: they count toward net
   * but not toward a balance. Sum of `changeCents` plus this equals `netCents`.
   */
  beforeOpeningCents: z.number().int(),
});
export type LedgerResponse = z.infer<typeof ledgerResponse>;
