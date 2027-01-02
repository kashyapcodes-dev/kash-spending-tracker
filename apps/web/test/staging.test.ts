/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@kash/db";
import {
  PRESET_MAPPING,
  call,
  createUser,
  db,
  inviteAndAccept,
  seedAccount,
  seedCategory,
  seedPreset,
  seedStaged,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

const CSV =
  "Date,Name,Amt\n2026-11-02,Trader Joes,12.50\n2026-11-03,Bus,7.25\n";
const upload = (
  text: string,
  extra: Record<string, string> = {},
  name = "bank.csv",
) => {
  const fd = new FormData();
  fd.set("file", new File([text], name, { type: "text/csv" }));
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
};

let owner: TestUser;
let viewer: TestUser;
let stranger: TestUser;
let A: string;
let B: string;
let groceries: string;

beforeAll(async () => {
  [owner, viewer, stranger] = await Promise.all([
    createUser("owner"),
    createUser("viewer"),
    createUser("stranger"),
  ]);
  A = owner.budgetId;
  B = stranger.budgetId;
  await inviteAndAccept(owner, A, viewer, "viewer");
  groceries = (await seedCategory(owner, A, "Groceries")).id;
  await seedTransaction(owner, A, {
    name: "Trader Joes",
    categoryId: groceries,
    date: "2026-10-01",
    amountCents: 999,
  });
});

const stage = (user: TestUser, budgetId: string, fd: FormData) =>
  call<any>("stageCsv", { user, params: { budgetId }, formData: fd });

describe("M5-API-1 CSV: analyze, stage, review, accept", () => {
  it("runs the whole flow", async () => {
    const a = await call<any>("analyzeCsv", {
      user: owner,
      params: { budgetId: A },
      formData: upload(CSV),
    });
    expect(a.status).toBe(200);
    expect(a.body.headers).toEqual(["Date", "Name", "Amt"]);
    expect(a.body.preset).toBeNull();
    expect(a.body.rowCount).toBe(2);

    const mapping = { ...PRESET_MAPPING };
    const s = await stage(
      owner,
      A,
      upload(CSV, { mapping: JSON.stringify(mapping) }),
    );
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ staged: 2, duplicates: 0 });

    const q = await call<any>("listStaged", {
      user: owner,
      params: { budgetId: A },
      query: { batchId: s.body.batchId },
    });
    expect(q.body.items).toHaveLength(2);
    const joes = q.body.items.find((r: any) => r.name === "Trader Joes");
    expect(joes.suggestedCategoryId).toBe(groceries);
    expect(q.body.pendingCount).toBeGreaterThanOrEqual(2);

    const acc = await call<any>("acceptStaged", {
      user: owner,
      params: { budgetId: A },
      body: { items: q.body.items.map((r: any) => ({ id: r.id })) },
    });
    expect(acc.status).toBe(200);
    expect(acc.body.accepted).toBe(2);
    const txs = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, A));
    const imported = txs.filter(t => t.source === "csv");
    expect(imported).toHaveLength(2);
    expect(imported.find(t => t.name === "Trader Joes")?.categoryId).toBe(
      groceries,
    );
    const rows = await db()
      .select()
      .from(schema.stagedTransactions)
      .where(eq(schema.stagedTransactions.batchId, s.body.batchId));
    expect(rows.every(r => r.status === "accepted" && r.transactionId)).toBe(
      true,
    );
  });

  it("M5-API-2 staging the same CSV again flags likely duplicates", async () => {
    const s = await stage(
      owner,
      A,
      upload(CSV, { mapping: JSON.stringify(PRESET_MAPPING) }),
    );
    expect(s.body).toMatchObject({ staged: 2, duplicates: 2 });
    const q = await call<any>("listStaged", {
      user: owner,
      params: { budgetId: A },
      query: { batchId: s.body.batchId },
    });
    for (const r of q.body.items) {
      expect(r.duplicateConfidence).toBe("likely");
      expect(r.duplicateOf).toMatchObject({ name: r.name });
    }
    const dups = await call<any>("listStaged", {
      user: owner,
      params: { budgetId: A },
      query: { batchId: s.body.batchId, duplicates: "true" },
    });
    expect(dups.body.items).toHaveLength(2);
  });

  it("a saved preset is applied automatically on the next upload", async () => {
    const saved = await call<any>("createImportPreset", {
      user: owner,
      params: { budgetId: A },
      body: { name: "My bank", mapping: PRESET_MAPPING },
    });
    expect(saved.status).toBe(201);
    const a = await call<any>("analyzeCsv", {
      user: owner,
      params: { budgetId: A },
      formData: upload(CSV),
    });
    expect(a.body.preset).toMatchObject({ id: saved.body.id, builtIn: false });
    const list = await call<any>("listImportPresets", {
      user: viewer,
      params: { budgetId: A },
    });
    expect(list.body.items.some((p: any) => p.builtIn)).toBe(true);
    expect(list.body.items.some((p: any) => p.id === saved.body.id)).toBe(true);
  });

  it("built-in presets cannot be changed or deleted (403)", async () => {
    const r = await call<any>("updateImportPreset", {
      user: owner,
      params: { budgetId: A, presetId: "chase-card" },
      body: { name: "x" },
    });
    expect(r.status).toBe(403);
    const d = await call<any>("deleteImportPreset", {
      user: owner,
      params: { budgetId: A, presetId: "chase-card" },
    });
    expect(d.status).toBe(403);
  });

  it("a mapping that does not fit the file is a 422 naming the column", async () => {
    const r = await stage(
      owner,
      A,
      upload("Foo,Bar\n1,2\n", { mapping: JSON.stringify(PRESET_MAPPING) }),
    );
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain("Date");
  });
});

describe("M5-API-3 accept is all-or-nothing", () => {
  it("one pending-at-bank row refuses the whole request", async () => {
    const ok = await seedStaged(A, { name: "Fine" });
    const held = await seedStaged(A, { name: "Held", pendingAtBank: true });
    const before = await snapshot(A);
    const r = await call<any>("acceptStaged", {
      user: owner,
      params: { budgetId: A },
      body: { items: [{ id: ok.stagedId }, { id: held.stagedId }] },
    });
    expect(r.status).toBe(409);
    expect(await snapshot(A)).toEqual(before);
  });
  it("accepting twice is a conflict, not a second transaction", async () => {
    const st = await seedStaged(A, { name: "Once" });
    const body = { items: [{ id: st.stagedId }] };
    expect(
      (
        await call("acceptStaged", {
          user: owner,
          params: { budgetId: A },
          body,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("acceptStaged", {
          user: owner,
          params: { budgetId: A },
          body,
        })
      ).status,
    ).toBe(409);
  });
});

describe("M5-API-4 discarding a batch", () => {
  it("removes pending rows and keeps accepted transactions", async () => {
    const one = await seedStaged(A, { name: "Keep me" });
    const two = await db()
      .insert(schema.stagedTransactions)
      .values({
        budgetId: A,
        batchId: one.batchId,
        source: "csv",
        type: "expense",
        name: "Drop me",
        amountCents: 100,
        date: "2026-11-06",
      })
      .returning();
    await call("acceptStaged", {
      user: owner,
      params: { budgetId: A },
      body: { items: [{ id: one.stagedId }] },
    });
    const r = await call("discardImportBatch", {
      user: owner,
      params: { budgetId: A, batchId: one.batchId },
    });
    expect(r.status).toBe(204);
    const left = await db()
      .select()
      .from(schema.stagedTransactions)
      .where(eq(schema.stagedTransactions.batchId, one.batchId));
    expect(left.map(x => x.name)).toEqual(["Keep me"]);
    expect(two[0]).toBeDefined();
    const txs = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, A));
    expect(txs.some(t => t.name === "Keep me")).toBe(true);
    expect(txs.some(t => t.name === "Drop me")).toBe(false);
  });
});

describe("M5-AZ cross-budget references", () => {
  it("AZ-1 a viewer can read the queue and cannot stage, accept or dismiss", async () => {
    expect(
      (await call("listStaged", { user: viewer, params: { budgetId: A } }))
        .status,
    ).toBe(200);
    expect(
      (
        await call("listImportBatches", {
          user: viewer,
          params: { budgetId: A },
        })
      ).status,
    ).toBe(200);
    const st = await seedStaged(A);
    for (const [id, body] of [
      ["acceptStaged", { items: [{ id: st.stagedId }] }],
      ["dismissStaged", { ids: [st.stagedId] }],
    ] as const)
      expect(
        (await call(id, { user: viewer, params: { budgetId: A }, body }))
          .status,
      ).toBe(403);
    expect(
      (
        await stage(
          viewer,
          A,
          upload(CSV, { presetId: "generic-single-amount" }),
        )
      ).status,
    ).toBe(403);
  });

  it("AZ-3 staged ids from budget B through A's path -> 404, nothing written", async () => {
    const foreign = await seedStaged(B, { name: "B only" });
    const [bA, bB] = [await snapshot(A), await snapshot(B)];
    for (const [id, body] of [
      ["acceptStaged", { items: [{ id: foreign.stagedId }] }],
      ["dismissStaged", { ids: [foreign.stagedId] }],
    ] as const) {
      const r = await call(id, { user: owner, params: { budgetId: A }, body });
      expect(r.status).toBe(404);
    }
    expect(await snapshot(A)).toEqual(bA);
    expect(await snapshot(B)).toEqual(bB);
  });

  it("AZ-4 a categoryId from another budget -> 422", async () => {
    const foreignCat = await seedCategory(stranger, B, "Elsewhere");
    const st = await seedStaged(A);
    const before = await snapshot(A);
    const r = await call("acceptStaged", {
      user: owner,
      params: { budgetId: A },
      body: { items: [{ id: st.stagedId, categoryId: foreignCat.id }] },
    });
    expect(r.status).toBe(422);
    const u = await call("updateStaged", {
      user: owner,
      params: { budgetId: A, stagedId: st.stagedId },
      body: { suggestedCategoryId: foreignCat.id },
    });
    expect(u.status).toBe(422);
    expect(await snapshot(A)).toEqual(before);
  });

  it("AZ-5 a preset or batch from budget B under A's path -> 404", async () => {
    const preset = await seedPreset(B);
    const batch = await seedStaged(B);
    const before = await snapshot(B);
    expect(
      (await stage(owner, A, upload(CSV, { presetId: preset.id }))).status,
    ).toBe(404);
    expect(
      (
        await call("updateImportPreset", {
          user: owner,
          params: { budgetId: A, presetId: preset.id },
          body: { name: "x" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("deleteImportPreset", {
          user: owner,
          params: { budgetId: A, presetId: preset.id },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("discardImportBatch", {
          user: owner,
          params: { budgetId: A, batchId: batch.batchId },
        })
      ).status,
    ).toBe(404);
    expect(await snapshot(B)).toEqual(before);
  });
});

describe("AC-20 AC-21 fund money returns through checking", () => {
  const statements = {
    checking:
      "2026-06-25,Card payment,1200.00\n2026-06-23,From travel savings,-1200.00\n",
    savings: "2026-06-23,To checking,1200.00\n",
    card: "2026-06-25,Payment received,-1200.00\n",
  };
  type File_ = keyof typeof statements;
  const orders: File_[][] = [
    ["checking", "savings", "card"],
    ["checking", "card", "savings"],
    ["savings", "checking", "card"],
    ["savings", "card", "checking"],
    ["card", "checking", "savings"],
    ["card", "savings", "checking"],
  ];

  it.each(orders)(
    "staged %s, %s, %s: pairs savings with checking and checking with the card",
    async (...order) => {
      const u = await createUser("fund-pairs");
      const params = { budgetId: u.budgetId };
      const account = async (kind: "checking" | "savings" | "credit") =>
        (await seedAccount(u, u.budgetId, { kind, name: kind })).id;
      const ids = {
        checking: await account("checking"),
        savings: await account("savings"),
        card: await account("credit"),
      };
      for (const file of order) {
        const r = await stage(
          u,
          u.budgetId,
          upload("Date,Name,Amt\n" + statements[file], {
            accountId: ids[file],
            mapping: JSON.stringify({ ...PRESET_MAPPING, importIncome: true }),
          }),
        );
        expect(r.status, JSON.stringify(r.body)).toBe(201);
      }
      const list = async () =>
        (
          await call<any>("listStaged", {
            user: u,
            params,
            query: { status: "pending" },
          })
        ).body.items as any[];
      const items = await list();
      const row = (name: string) => items.find(s => s.name === name);
      const suggested = (name: string) => row(name).suggestedTransferAccountId;
      expect(suggested("To checking")).toBe(ids.checking);
      expect(suggested("From travel savings")).toBe(ids.savings);
      expect(suggested("Card payment")).toBe(ids.card);
      expect(suggested("Payment received")).toBe(ids.checking);

      const accepted = await call("acceptStaged", {
        user: u,
        params,
        body: {
          items: [
            { id: row("To checking").id, transferAccountId: ids.checking },
            { id: row("Card payment").id, transferAccountId: ids.card },
          ],
        },
      });
      expect(accepted.status).toBe(200);
      // Each move is one transfer and its other side is gone.
      expect(await list()).toEqual([]);
      const made = (await snapshot(u.budgetId)).transactions;
      expect(made.map(t => t.type)).toEqual(["transfer", "transfer"]);
      const summary = await call<any>("reportSummary", {
        user: u,
        params,
        query: { from: "2026-06-01", to: "2026-06-30" },
      });
      expect(summary.body.totals).toMatchObject({
        incomeCents: 0,
        expenseCents: 0,
      });
    },
  );
});

describe("AC-11 a money-in row accepted as a refund", () => {
  const accept = (user: TestUser, budgetId: string, items: unknown[]) =>
    call<any>("acceptStaged", {
      user,
      params: { budgetId },
      body: { items },
    });
  const moneyIn = (over: Parameters<typeof seedStaged>[1] = {}) =>
    seedStaged(A, {
      type: "income",
      name: "Airline credit",
      amountCents: 40_000,
      date: "2026-06-12",
      ...over,
    });

  it("AC-11 a CSV money-in row lowers spending and leaves income alone", async () => {
    const u = await createUser("refunds");
    const params = { budgetId: u.budgetId };
    const travel = (await seedCategory(u, u.budgetId, "Travel")).id;
    await seedTransaction(u, u.budgetId, {
      categoryId: travel,
      date: "2026-06-10",
      amountCents: 120_000,
    });
    const staged = await stage(
      u,
      u.budgetId,
      upload("Date,Name,Amt\n2026-06-12,Airline credit,-400.00\n", {
        mapping: JSON.stringify({ ...PRESET_MAPPING, importIncome: true }),
      }),
    );
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const queue = async () =>
      (await call<any>("listStaged", { user: u, params })).body.items;
    const [row] = await queue();
    const r = await accept(u, u.budgetId, [
      { id: row.id, asRefund: true, categoryId: travel },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const made = (await snapshot(u.budgetId)).transactions.find(
      t => t.id === r.body.transactionIds[0],
    );
    expect(made).toMatchObject({
      type: "refund",
      categoryId: travel,
      amountCents: 40_000,
    });
    // The staged row keeps the bank's direction.
    expect((await queue())[0]).toMatchObject({
      type: "income",
      status: "accepted",
    });
    const summary = await call<any>("reportSummary", {
      user: u,
      params,
      query: { from: "2026-06-01", to: "2026-06-30" },
    });
    expect(summary.body.totals).toMatchObject({
      incomeCents: 0,
      expenseCents: 80_000,
    });
  });

  it("AC-11 refuses anything but a money-in row with an expense category", async () => {
    const salary = (await seedCategory(owner, A, "Salary", "income")).id;
    const savings = (await seedAccount(owner, A)).id;
    const out = await seedStaged(A, { name: "Money out" });
    const moneyInRow = await moneyIn({ suggestedCategoryId: groceries });
    const good = await moneyIn();
    const before = await snapshot(A);
    const ok = { id: good.stagedId, asRefund: true, categoryId: groceries };
    const id = moneyInRow.stagedId;
    for (const bad of [
      { id: out.stagedId, asRefund: true, categoryId: groceries },
      // A suggestion is not enough: the category must be chosen.
      { id, asRefund: true },
      { id, asRefund: true, categoryId: null },
      { id, asRefund: true, categoryId: salary },
      { id, asRefund: true, transferAccountId: savings },
      {
        id,
        asRefund: true,
        categoryId: groceries,
        transferAccountId: savings,
      },
    ]) {
      const r = await accept(owner, A, [ok, bad]);
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    expect(await snapshot(A)).toEqual(before);
    const pending = await db()
      .select()
      .from(schema.stagedTransactions)
      .where(eq(schema.stagedTransactions.batchId, good.batchId));
    expect(pending.map(r => r.status)).toEqual(["pending"]);
  });

  it("AC-11 leaves the other side of a suggested transfer pending", async () => {
    const savings = (await seedAccount(owner, A)).id;
    const other = await seedStaged(A, {
      name: "Other side",
      amountCents: 40_000,
      accountId: savings,
    });
    const row = await moneyIn({
      transferPairId: other.stagedId,
      suggestedTransferAccountId: savings,
    });
    const r = await accept(owner, A, [
      { id: row.stagedId, asRefund: true, categoryId: groceries },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [left] = await db()
      .select()
      .from(schema.stagedTransactions)
      .where(eq(schema.stagedTransactions.id, other.stagedId));
    expect(left).toMatchObject({ status: "pending", duplicateOf: null });
  });

  it("AC-19 a viewer gets 403 and a non-member 404", async () => {
    const row = await moneyIn();
    const before = await snapshot(A);
    const items = [{ id: row.stagedId, asRefund: true, categoryId: groceries }];
    expect((await accept(viewer, A, items)).status).toBe(403);
    expect((await accept(stranger, A, items)).status).toBe(404);
    expect(await snapshot(A)).toEqual(before);
  });
});
