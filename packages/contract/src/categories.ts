import { z } from "zod";
import { budgetIdParams, categoryKindSchema, uuidSchema } from "./common";

export const categorySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  /** M10: income categories group money in, expense categories money out. */
  kind: categoryKindSchema,
  isActive: z.boolean(),
  transactionCount: z.number().int(),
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
  .object({ name: categoryName.optional(), isActive: z.boolean().optional() })
  .refine(v => v.name !== undefined || v.isActive !== undefined, {
    message: "Provide name or isActive",
  });

export const categoryParams = budgetIdParams.extend({ categoryId: uuidSchema });
