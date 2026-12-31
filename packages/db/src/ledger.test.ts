/**
 * M10 database tests: the backfill migration (M10-DB-1) and the transfer constraints (M10-DB-2).
 */
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationsFolder, runMigrations } from "./migrate";

const ADMIN =
  process.env.TEST_ADMIN_DATABASE_URL ??
  "postgres://kash:kash@localhost:54329/postgres";
const at = (db: string) => {
  const u = new URL(ADMIN);
  u.pathname = `/${db}`;
  return u.toString();
};

async function freshDb(name: string) {
  const admin = new Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
}

/** A copy of the migrations folder that stops after `lastIdx`. */
function migrationsUpTo(lastIdx: number): string {
  const dir = mkdtempSync(join(tmpdir(), `kash-mig${lastIdx}-`));
  cpSync(migrationsFolder, dir, { recursive: true });
  const jp = join(dir, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(jp, "utf8"));
  journal.entries = journal.entries.filter(
    (e: { idx: number }) => e.idx <= lastIdx,
  );
  writeFileSync(jp, JSON.stringify(journal));
  return dir;
}

const TOTALS = `
  select budget_id,
    sum(amount_cents) filter (where type::text = 'income')::int as income,
    sum(amount_cents) filter (where type::text = 'expense')::int as expense,
    count(*)::int as n
  from transactions group by budget_id order by budget_id`;

describe("M10-DB-1 backfill on a seeded pre-M10 database", () => {
  const DB = "kash_db_m10_backfill";
  let c: Client;
  let pre: string;
  let budgets: { alpha: string; bravo: string };
  let ids: Record<string, string>;
  let before: unknown[];

  beforeAll(async () => {
    pre = migrationsUpTo(5);
    await freshDb(DB);
    await runMigrations(at(DB), pre);
    c = new Client({ connectionString: at(DB) });
    await c.connect();
    const one = async (sql: string, p: unknown[] = []) =>
      (await c.query(sql, p)).rows[0].id as string;
    await c.query(
      `insert into "user"(id,name,email) values ('u','U','u@x.test')`,
    );
    const alpha = await one(
      `insert into budgets(name,created_by,created_at) values ('Alpha','u','2026-03-04T23:30:00Z') returning id`,
    );
    const bravo = await one(
      `insert into budgets(name,created_by,created_at) values ('Bravo','u','2026-05-01T12:00:00Z') returning id`,
    );
    budgets = { alpha, bravo };
    const food = await one(
      `insert into categories(budget_id,name) values ($1,'Food') returning id`,
      [alpha],
    );
    const salary = await one(
      `insert into categories(budget_id,name) values ($1,'Salary') returning id`,
      [alpha],
    );
    const refunds = await one(
      `insert into categories(budget_id,name) values ($1,'Refunds') returning id`,
      [alpha],
    );
    const unused = await one(
      `insert into categories(budget_id,name) values ($1,'Unused') returning id`,
      [alpha],
    );
    const conn = await one(
      `insert into bank_connections(budget_id,provider,secret_encrypted) values ($1,'plaid','x') returning id`,
      [alpha],
    );
    // Two bank accounts named alike, one named like the default account.
    const checking = await one(
      `insert into bank_accounts(connection_id,budget_id,external_id,name,type) values ($1,$2,'e1','Checking','depository') returning id`,
      [conn, alpha],
    );
    const checking2 = await one(
      `insert into bank_accounts(connection_id,budget_id,external_id,name,type) values ($1,$2,'e2','checking','depository') returning id`,
      [conn, alpha],
    );
    const card = await one(
      `insert into bank_accounts(connection_id,budget_id,external_id,name,type) values ($1,$2,'e3','Main','credit') returning id`,
      [conn, alpha],
    );
    const tx = (
      b: string,
      type: string,
      cents: number,
      date: string,
      cat: string | null = null,
      bank: string | null = null,
    ) =>
      one(
        `insert into transactions(budget_id,type,name,amount_cents,date,category_id,bank_account_id) values ($1,$2,'x',$3,$4,$5,$6) returning id`,
        [b, type, cents, date, cat, bank],
      );
    ids = {
      food,
      salary,
      refunds,
      unused,
      checking,
      checking2,
      card,
      manual: await tx(alpha, "expense", 1250, "2026-04-02", food),
      pay: await tx(alpha, "income", 500000, "2026-04-01", salary),
      refundOut: await tx(alpha, "expense", 300, "2026-04-03", refunds),
      refundIn: await tx(alpha, "income", 300, "2026-04-04", refunds),
      synced: await tx(alpha, "expense", 999, "2026-03-20", food, checking),
      cardTx: await tx(alpha, "expense", 4000, "2026-04-10", null, card),
      bravoTx: await tx(bravo, "income", 7, "2026-06-01"),
    };
    const batch = await one(
      `insert into import_batches(budget_id,source,label) values ($1,'plaid','Bank') returning id`,
      [alpha],
    );
    // A staged income row suggesting an expense category: the suggestion must be dropped.
    ids.staged = await one(
      `insert into staged_transactions(budget_id,batch_id,bank_account_id,source,type,name,amount_cents,date,suggested_category_id) values ($1,$2,$3,'plaid','income','refund',5,'2026-04-05',$4) returning id`,
      [alpha, batch, checking, food],
    );
    before = (await c.query(TOTALS)).rows;
    await runMigrations(at(DB));
  });
  afterAll(async () => {
    await c.end();
    rmSync(pre, { recursive: true, force: true });
  });

  it("creates one default account per budget, opened on the earliest transaction date", async () => {
    const rows = (
      await c.query(
        `select budget_id, name, kind::text, opening_date::text, opening_balance_cents from accounts where is_default order by budget_id`,
      )
    ).rows;
    expect(rows).toHaveLength(2);
    const byBudget = Object.fromEntries(rows.map(r => [r.budget_id, r]));
    expect(byBudget[budgets.alpha]).toMatchObject({
      name: "Main",
      kind: "checking",
      opening_date: "2026-03-20",
      opening_balance_cents: 0,
    });
    expect(byBudget[budgets.bravo].opening_date).toBe("2026-06-01");
  });

  it("uses the budget's creation date (UTC) when there are no transactions", async () => {
    await freshDb("kash_db_m10_empty");
    await runMigrations(at("kash_db_m10_empty"), pre);
    const e = new Client({ connectionString: at("kash_db_m10_empty") });
    await e.connect();
    await e.query(
      `insert into "user"(id,name,email) values ('u','U','u@x.test')`,
    );
    await e.query(
      `insert into budgets(name,created_by,created_at) values ('Empty','u','2026-03-04T23:30:00-05:00')`,
    );
    await runMigrations(at("kash_db_m10_empty"));
    const r = (await e.query(`select opening_date::text d from accounts`)).rows;
    expect(r).toEqual([{ d: "2026-03-05" }]);
    await e.end();
  });

  it("gives every transaction an account; bank rows go to their bank account's ledger account", async () => {
    const missing = await c.query(
      `select count(*)::int n from transactions where account_id is null`,
    );
    expect(missing.rows[0].n).toBe(0);
    const acc = async (id: string) =>
      (
        await c.query(
          `select a.name, a.is_default from transactions t join accounts a on a.id = t.account_id where t.id = $1`,
          [id],
        )
      ).rows[0];
    expect(await acc(ids.manual as string)).toMatchObject({
      name: "Main",
      is_default: true,
    });
    const synced = await c.query(
      `select account_id from transactions where id = $1`,
      [ids.synced],
    );
    expect(synced.rows[0].account_id).toBe(ids.checking);
  });

  it("totals before and after are identical", async () => {
    expect((await c.query(TOTALS)).rows).toEqual(before);
    const transfers = await c.query(
      `select count(*)::int n from transactions where type::text = 'transfer'`,
    );
    expect(transfers.rows[0].n).toBe(0);
  });

  it("links every bank account to its own ledger account with a unique name and mapped kind", async () => {
    const rows = (
      await c.query(
        `select ba.id, ba.account_id, a.name, a.kind::text kind, a.opening_date::text od from bank_accounts ba join accounts a on a.id = ba.account_id order by ba.external_id`,
      )
    ).rows;
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.account_id).toBe(r.id);
    const [c1, c2, card] = rows;
    // One of the two "checking" accounts keeps its name; the other gets an id suffix.
    const suffixed = (r: { id: string; name: string }) =>
      r.name.endsWith(` (${r.id.slice(0, 8)})`);
    expect([suffixed(c1), suffixed(c2)].sort()).toEqual([false, true]);
    expect(card.name).toBe(`Main (${String(ids.card).slice(0, 8)})`);
    expect(card.kind).toBe("credit");
    expect(c1.kind).toBe("checking");
    expect(c1.od).toBe("2026-03-20");
    // A bank account with no transactions opens on the budget's creation date.
    expect(c2.od).toBe("2026-03-04");
    const staged = (
      await c.query(
        `select account_id, suggested_category_id from staged_transactions where id = $1`,
        [ids.staged],
      )
    ).rows[0];
    expect(staged.account_id).toBe(ids.checking);
    expect(staged.suggested_category_id).toBeNull();
  });

  it("backfills category kinds from usage and splits a category used both ways", async () => {
    const kinds = (
      await c.query(
        `select name, kind::text kind from categories where budget_id = $1 order by name, kind`,
        [budgets.alpha],
      )
    ).rows.map(r => `${r.name}:${r.kind}`);
    expect(kinds).toEqual([
      "Food:expense",
      "Refunds:expense",
      "Refunds:income",
      "Salary:income",
      "Unused:expense",
    ]);
    const cat = async (id: string) =>
      (
        await c.query(
          `select c.id, c.kind::text kind from transactions t join categories c on c.id = t.category_id where t.id = $1`,
          [id],
        )
      ).rows[0];
    expect((await cat(ids.refundOut as string)).id).toBe(ids.refunds);
    const twin = await cat(ids.refundIn as string);
    expect(twin.kind).toBe("income");
    expect(twin.id).not.toBe(ids.refunds);
    // No row's category has the wrong kind.
    const wrong = await c.query(
      `select count(*)::int n from transactions t join categories c on c.id = t.category_id where c.kind::text <> t.type::text`,
    );
    expect(wrong.rows[0].n).toBe(0);
  });
});

describe("M10-DB-2 constraints reject malformed transfers", () => {
  const DB = "kash_db_m10_checks";
  let c: Client;
  let b: string;
  let a1: string;
  let a2: string;
  let cat: string;
  let otherAccount: string;

  beforeAll(async () => {
    await freshDb(DB);
    await runMigrations(at(DB));
    c = new Client({ connectionString: at(DB) });
    await c.connect();
    const one = async (sql: string, p: unknown[] = []) =>
      (await c.query(sql, p)).rows[0].id as string;
    await c.query(
      `insert into "user"(id,name,email) values ('u','U','u@x.test')`,
    );
    b = await one(
      `insert into budgets(name,created_by) values ('B1','u') returning id`,
    );
    const b2 = await one(
      `insert into budgets(name,created_by) values ('B2','u') returning id`,
    );
    const acct = (budget: string, name: string, isDefault = false) =>
      one(
        `insert into accounts(budget_id,name,kind,opening_date,is_default) values ($1,$2,'checking','2026-01-01',$3) returning id`,
        [budget, name, isDefault],
      );
    a1 = await acct(b, "One", true);
    a2 = await acct(b, "Two");
    otherAccount = await acct(b2, "Theirs", true);
    cat = await one(
      `insert into categories(budget_id,name) values ($1,'Food') returning id`,
      [b],
    );
  });
  afterAll(async () => {
    await c.end();
  });

  const insert = (cols: Record<string, unknown>) => {
    const all = {
      budget_id: b,
      name: "x",
      amount_cents: 100,
      date: "2026-02-01",
      ...cols,
    };
    const keys = Object.keys(all);
    return c.query(
      `insert into transactions(${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")})`,
      Object.values(all),
    );
  };

  it("accepts a well-formed transfer, income and expense (control)", async () => {
    await insert({ type: "transfer", account_id: a1, to_account_id: a2 });
    await insert({ type: "expense", account_id: a1, category_id: cat });
    await insert({ type: "income", account_id: a2 });
  });

  it.each([
    [
      "transfer without destination",
      () => ({ type: "transfer", account_id: a1 }),
      /transactions_transfer_destination/,
    ],
    [
      "transfer to the same account",
      () => ({ type: "transfer", account_id: a1, to_account_id: a1 }),
      /transactions_transfer_distinct/,
    ],
    [
      "transfer with a category",
      () => ({
        type: "transfer",
        account_id: a1,
        to_account_id: a2,
        category_id: cat,
      }),
      /transactions_transfer_no_category/,
    ],
    [
      "expense with a destination",
      () => ({ type: "expense", account_id: a1, to_account_id: a2 }),
      /transactions_transfer_destination/,
    ],
    [
      "no account",
      () => ({ type: "expense" }),
      /null value in column "account_id"/,
    ],
    [
      "an account of another budget",
      () => ({ type: "expense", account_id: otherAccount }),
      /transactions_account_budget_fk/,
    ],
    [
      "a destination of another budget",
      () => ({ type: "transfer", account_id: a1, to_account_id: otherAccount }),
      /transactions_to_account_budget_fk/,
    ],
  ])("rejects %s", async (_name, cols, err) => {
    await expect(insert(cols())).rejects.toThrow(err);
  });

  it("refuses to delete an account that has transactions, and allows two defaults in no budget", async () => {
    await expect(
      c.query(`delete from accounts where id = $1`, [a2]),
    ).rejects.toThrow(/transactions_to_account_budget_fk|foreign key/);
    await expect(
      c.query(`update accounts set is_default = true where id = $1`, [a2]),
    ).rejects.toThrow(/accounts_one_default_uq/);
  });

  it("names are unique per budget, case-insensitive", async () => {
    await expect(
      c.query(
        `insert into accounts(budget_id,name,kind,opening_date) values ($1,'ONE','cash','2026-01-01')`,
        [b],
      ),
    ).rejects.toThrow(/accounts_budget_lower_name_uq/);
  });
});
