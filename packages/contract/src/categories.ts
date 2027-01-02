import { z } from "zod";
import {
  budgetIdParams,
  categoryKindSchema,
  dateStringSchema,
  uuidSchema,
} from "./common";

/** The account that pays for an expense category (ADR-0019). */
export const categoryFundSchema = z.object({
  accountId: uuidSchema,
  /** Rows dated before this do not count toward the fund. */
  startDate: dateStringSchema,
});
export type CategoryFund = z.infer<typeof categoryFundSchema>;

export const categorySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  /** M10: income categories group money in, expense categories money out. */
  kind: categoryKindSchema,
  isActive: z.boolean(),
  transactionCount: z.number().int(),
  fund: categoryFundSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Category = z.infer<typeof categorySchema>;

export const categoryName = z.string().trim().min(2).max(200);

export const listCategoriesQuery = z.object({
  active: z.enum(["true", "false"]).optional(),
  kind: categoryKindSchema.optional(),
});
export const categoryListSchema = z.object({ items: z.array(categorySchema) });

export const createCategoryBody = z.object({
  name: categoryName,
  kind: categoryKindSchema,
});
export const updateCategoryBody = z
  .object({
    name: categoryName.optional(),
    isActive: z.boolean().optional(),
    /** Link (an omitted start date is the account's opening date); `null` unlinks. */
    fund: categoryFundSchema.partial({ startDate: true }).nullable().optional(),
  })
  .refine(
    v =>
      v.name !== undefined || v.isActive !== undefined || v.fund !== undefined,
    { message: "Provide name, isActive or fund" },
  );
export type UpdateCategoryBody = z.infer<typeof updateCategoryBody>;

export const categoryParams = budgetIdParams.extend({ categoryId: uuidSchema });
