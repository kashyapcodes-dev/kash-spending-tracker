import { z } from "zod";
import {
  amountCentsSchema,
  budgetIdParams,
  dateStringSchema,
  pageSchema,
  paginationQuerySchema,
  transactionTypeSchema,
  uuidSchema,
} from "./common";
import { transactionShapeIssues } from "./ledger";

export const transactionSchema = z.object({
  id: uuidSchema,
  type: transactionTypeSchema,
  name: z.string(),
  amountCents: z.number().int(),
  date: dateStringSchema,
  categoryId: uuidSchema.nullable(),
  /** The account the money is in (the source of a transfer). */
  accountId: uuidSchema,
  /** A transfer's destination; null for income and expense. */
  toAccountId: uuidSchema.nullable(),
  notes: z.string().nullable(),
  /** Where it came from: typed in, a CSV import, or a bank sync. */
  source: z.enum(["manual", "csv", "plaid", "simplefin"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Transaction = z.infer<typeof transactionSchema>;

const nameSchema = z.string().trim().min(1).max(500);
const notesSchema = z.string().max(5000);

export const newTransactionSchema = z
  .object({
    type: transactionTypeSchema,
    name: nameSchema,
    amountCents: amountCentsSchema,
    date: dateStringSchema,
    categoryId: uuidSchema.nullish(),
    /** Defaults to the budget's default account. */
    accountId: uuidSchema.optional(),
    /** Required for, and only for, a transfer. */
    toAccountId: uuidSchema.nullish(),
    notes: notesSchema.nullish(),
  })
  .superRefine((t, ctx) => {
    for (const i of transactionShapeIssues(t))
      ctx.addIssue({ code: "custom", path: i.path, message: i.message });
  });
export type NewTransaction = z.infer<typeof newTransactionSchema>;

export const createTransactionsBody = z.object({
  items: z.array(newTransactionSchema).min(1).max(500),
});
export const createTransactionsResponse = z.object({
  items: z.array(transactionSchema),
});

export const updateTransactionBody = z
  .object({
    type: transactionTypeSchema,
    name: nameSchema,
    amountCents: amountCentsSchema,
    date: dateStringSchema,
    categoryId: uuidSchema.nullable(),
    accountId: uuidSchema,
    toAccountId: uuidSchema.nullable(),
    notes: notesSchema.nullable(),
  })
  .partial()
  .refine(v => Object.keys(v).length > 0, {
    message: "Provide at least one field",
  });
export type UpdateTransactionBody = z.infer<typeof updateTransactionBody>;

export const listTransactionsQuery = paginationQuerySchema.extend({
  type: transactionTypeSchema.optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  categoryId: z.union([z.literal("none"), uuidSchema]).optional(),
  /** Rows in or out of this account (either side of a transfer). */
  accountId: uuidSchema.optional(),
  q: z.string().min(1).max(200).optional(),
});
export type ListTransactionsQuery = z.infer<typeof listTransactionsQuery>;
export const transactionPageSchema = pageSchema(transactionSchema);

export const transactionParams = budgetIdParams.extend({
  transactionId: uuidSchema,
});
