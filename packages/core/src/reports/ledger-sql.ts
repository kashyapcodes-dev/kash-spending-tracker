/**
 * SQL forms of the ledger rules in `@kash/contract` (`FLOW_SIGN`, `SOURCE_LEG_SIGN`). The CASE
 * expressions are built from those constants, so the SQL path and the in-memory path cannot drift.
 * No text is spliced in: the type names and signs are bound parameters.
 */
import { sql, type SQL } from "drizzle-orm";
import { schema } from "@kash/db";
import { FLOW_SIGN, SOURCE_LEG_SIGN } from "@kash/contract";

const t = schema.transactions;

function signedCase(signs: Record<string, number>): SQL {
  const whens = Object.entries(signs).map(
    ([type, sign]) =>
      sql`when ${type}::text then ${sign}::int * ${t.amountCents}`,
  );
  return sql`(case ${t.type}::text ${sql.join(whens, sql` `)} else 0 end)`;
}

/** A row's contribution to net: +income, -expense, 0 for a transfer. */
export const netContribution: SQL = signedCase(FLOW_SIGN);

/** A row's balance change on its own account (`account_id`). */
export const sourceLegDelta: SQL = signedCase(SOURCE_LEG_SIGN);

/** Rows that are money in or out of the budget (not transfers). */
export const isFlow: SQL = sql`${t.type}::text <> 'transfer'`;
