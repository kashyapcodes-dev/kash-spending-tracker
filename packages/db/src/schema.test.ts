import { eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type DbHandle } from "./index";
import { runMigrations } from "./migrate";

const ADMIN =
  process.env.TEST_ADMIN_DATABASE_URL ??
  "postgres://kash:kash@localhost:54329/postgres";
const URL = ADMIN.replace(/\/[^/]*$/, "/kash_db_test");
let h: DbHandle;

beforeAll(async () => {
  const admin = new Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query("drop database if exists kash_db_test with (force)");
  await admin.query("create database kash_db_test");
  await admin.end();
  await runMigrations(URL);
  h = createDb(URL);
});
afterAll(async () => {
  await h.close();
});

let n = 0;
async function seed() {
  const id = `u${++n}-${Date.now()}`;
  await h.db
    .insert(schema.user)
    .values({ id, name: "U", email: `${id}@x.test` });
  const [budget] = await h.db
    .insert(schema.budgets)
    .values({ name: "Budget", createdBy: id })
    .returning();
  if (!budget) throw new Error("no budget");
  const [account] = await h.db
    .insert(schema.accounts)
    .values({
      budgetId: budget.id,
      name: "Main",
      kind: "checking",
      openingDate: "2026-01-01",
      isDefault: true,
    })
    .returning();
  if (!account) throw new Error("no account");
  return { userId: id, budgetId: budget.id, accountId: account.id };
}

describe("schema constraints (ADR-0002)", () => {
  it("rejects zero and negative amounts", async () => {
    const { budgetId, accountId } = await seed();
    for (const amountCents of [0, -1]) {
      await expect(
        h.db.insert(schema.transactions).values({
          budgetId,
          accountId,
          type: "expense",
          name: "x",
          amountCents,
          date: "2026-11-05",
        }),
      ).rejects.toThrow();
    }
  });

  it("stores a date as written, with no time zone shift", async () => {
    const { budgetId, accountId } = await seed();
    const [row] = await h.db
      .insert(schema.transactions)
      .values({
        budgetId,
        accountId,
        type: "expense",
        name: "x",
        amountCents: 1,
        date: "2026-03-08",
      })
      .returning();
    expect(row?.date).toBe("2026-03-08");
  });

  it("category names are unique per budget and kind, case-insensitively, but not across budgets", async () => {
    const a = await seed();
    const b = await seed();
    await h.db
      .insert(schema.categories)
      .values({ budgetId: a.budgetId, name: "Food" });
    await expect(
      h.db
        .insert(schema.categories)
        .values({ budgetId: a.budgetId, name: "fOOD" }),
    ).rejects.toThrow();
    await h.db
      .insert(schema.categories)
      .values({ budgetId: b.budgetId, name: "Food" });
    // M10: the same name may exist once as income and once as expense.
    await h.db
      .insert(schema.categories)
      .values({ budgetId: a.budgetId, name: "food", kind: "income" });
  });

  it("deleting a category uncategorises its transactions; deleting a budget cascades", async () => {
    const { userId, budgetId, accountId } = await seed();
    await h.db
      .insert(schema.budgetMembers)
      .values({ budgetId, userId, role: "owner" });
    const [cat] = await h.db
      .insert(schema.categories)
      .values({ budgetId, name: "Gone" })
      .returning();
    const [tx] = await h.db
      .insert(schema.transactions)
      .values({
        budgetId,
        accountId,
        type: "expense",
        name: "x",
        amountCents: 5,
        date: "2026-11-05",
        categoryId: cat?.id ?? null,
      })
      .returning();
    await h.db
      .delete(schema.categories)
      .where(eq(schema.categories.id, cat?.id ?? ""));
    const [after] = await h.db
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, tx?.id ?? ""));
    expect(after?.categoryId).toBeNull();

    await h.db.delete(schema.budgets).where(eq(schema.budgets.id, budgetId));
    expect(
      await h.db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.budgetId, budgetId)),
    ).toHaveLength(0);
    expect(
      await h.db
        .select()
        .from(schema.budgetMembers)
        .where(eq(schema.budgetMembers.budgetId, budgetId)),
    ).toHaveLength(0);
  });

  it("budget names must be 2 to 200 characters", async () => {
    await expect(
      h.db.insert(schema.budgets).values({ name: "x" }),
    ).rejects.toThrow();
  });
});
