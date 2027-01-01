import { desc, eq, and } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import { MAX_CSV_BYTES, type CsvPreviewResponse } from "@kash/contract";
import { requireBudgetRole, type Actor } from "../authz";
import { AppError, validationFailed } from "../errors";
import { previewCsv } from "../import";
import { currencyExponent } from "../money";

/** How many recent expenses to learn category names from. */
const KNOWN_EXPENSE_LIMIT = 5000;

export function importService(db: Database) {
  return {
    /** Parse a CSV and suggest categories. Writes nothing. */
    async previewCsv(
      actor: Actor,
      budgetId: string,
      csv: { text: string; bytes: number },
    ): Promise<CsvPreviewResponse> {
      const ctx = await requireBudgetRole(db, actor, budgetId, "editor");
      if (csv.bytes > MAX_CSV_BYTES)
        throw new AppError("payload_too_large", "CSV is larger than 5 MB");

      const [known, cats] = await Promise.all([
        ctx.db
          .select({
            name: schema.transactions.name,
            categoryId: schema.transactions.categoryId,
          })
          .from(schema.transactions)
          .where(
            and(
              eq(schema.transactions.budgetId, ctx.budgetId),
              eq(schema.transactions.type, "expense"),
            ),
          )
          .orderBy(desc(schema.transactions.date))
          .limit(KNOWN_EXPENSE_LIMIT),
        ctx.db
          .select({ id: schema.categories.id })
          .from(schema.categories)
          .where(
            and(
              eq(schema.categories.budgetId, ctx.budgetId),
              eq(schema.categories.isActive, true),
            ),
          ),
      ]);

      const result = previewCsv(
        csv.text,
        known,
        new Set(cats.map(c => c.id)),
        currencyExponent(ctx.budget.currency),
      );
      if (!result.ok) {
        throw validationFailed(
          result.reason === "unknown_columns"
            ? "Unrecognised CSV columns"
            : "No rows could be parsed",
          result.issues,
        );
      }
      return {
        preset: result.preset,
        candidates: result.candidates,
        issues: result.issues,
      };
    },
  };
}
