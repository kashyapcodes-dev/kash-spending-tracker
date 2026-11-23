/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@kash/db";
import { syncConnection } from "@kash/core";
import { ProviderError, fakeTx } from "@kash/integrations";
import {
  call,
  container,
  createUser,
  db,
  inviteAndAccept,
  seedCategory,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

let owner: TestUser;
let editor: TestUser;
let other: TestUser;
const bank = () => container().fakeBank!;
const deps = () => container().syncDeps!;
const sync = (id: string) => syncConnection(container().db.db, deps(), id);

async function connect(
  user: TestUser,
  budgetId: string,
  publicToken = "pub-secret-1",
) {
  const r = await call<any>("completeBankLink", {
    user,
    params: { budgetId },
    body: { provider: "plaid", publicToken },
  });
  expect(r.status).toBe(201);
  return r.body as {
    id: string;
    accounts: { id: string; externalId?: string; name: string }[];
  };
}
const queue = (budgetId: string, status = "pending", user: TestUser = owner) =>
  call<any>("listStaged", {
    user,
    params: { budgetId },
    query: { status },
  }).then(r => r.body.items as any[]);

beforeAll(async () => {
  bank().queue.length = 0; // drop the preloaded KASH_FAKE_BANK transactions
  [owner, editor, other] = await Promise.all([
    createUser("o"),
    createUser("e"),
    createUser("x"),
  ]);
  await inviteAndAccept(owner, owner.budgetId, editor, "editor");
});

describe("M5-API-5 link, encrypted storage, first sync, accept", () => {
  it("stores ciphertext, never the token, and stages on sync", async () => {
    bank().queue.push({
      added: [
        fakeTx({ externalId: "a1", name: "Cafe Uno", amountCents: 500 }),
        fakeTx({
          externalId: "a2",
          name: "Other account",
          accountExternalId: "acc-2",
          amountCents: 700,
        }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: "n1",
    });
    const conn = await connect(owner, owner.budgetId);
    const [row] = await db()
      .select()
      .from(schema.bankConnections)
      .where(eq(schema.bankConnections.id, conn.id));
    expect(row?.secretEncrypted).toMatch(/^v1\./);
    expect(row?.secretEncrypted).not.toContain("secret");
    const r = await sync(conn.id);
    expect(r).toMatchObject({ status: "ok", staged: 2 });
    const rows = await queue(owner.budgetId);
    expect(rows.map(x => x.name).sort()).toEqual(["Cafe Uno", "Other account"]);
    const acc = await call<any>("acceptStaged", {
      user: owner,
      params: { budgetId: owner.budgetId },
      body: { items: rows.map(x => ({ id: x.id })) },
    });
    expect(acc.status).toBe(200);
    const txs = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, owner.budgetId));
    expect(
      txs
        .filter(t => t.source === "plaid")
        .every(t => t.externalId && t.bankAccountId),
    ).toBe(true);
  });
});

describe("M5-U-8 sync job against the fake provider", () => {
  it("a second identical sync stages nothing new; modified updates pending; removal dismisses pending only", async () => {
    const o2 = await createUser("sync");
    const conn = await connect(o2, o2.budgetId, "p-u8");
    const first = {
      added: [
        fakeTx({ externalId: "m1", name: "Pending thing", amountCents: 300 }),
        fakeTx({ externalId: "m2", name: "Will accept", amountCents: 400 }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: "c1",
    };
    bank().queue.push(first);
    expect(await sync(conn.id)).toMatchObject({ staged: 2 });
    bank().queue.push(first);
    expect(await sync(conn.id)).toMatchObject({ status: "ok", staged: 0 });

    const staged = await call<any>("listStaged", {
      user: o2,
      params: { budgetId: o2.budgetId },
    });
    const accept = staged.body.items.find((x: any) => x.name === "Will accept");
    await call("acceptStaged", {
      user: o2,
      params: { budgetId: o2.budgetId },
      body: { items: [{ id: accept.id }] },
    });

    bank().queue.push({
      added: [],
      modified: [
        fakeTx({ externalId: "m1", name: "Pending thing", amountCents: 350 }),
        fakeTx({ externalId: "m2", name: "Will accept", amountCents: 450 }),
      ],
      removedIds: [],
      nextCursor: "c2",
    });
    const r = await sync(conn.id);
    expect(r).toMatchObject({ status: "ok", staged: 1, updated: 1 });
    const pending = await call<any>("listStaged", {
      user: o2,
      params: { budgetId: o2.budgetId },
      query: { status: "pending" },
    });
    const byName = Object.fromEntries(
      pending.body.items.map((x: any) => [x.name, x]),
    );
    expect(byName["Pending thing"].amountCents).toBe(350);
    // The accepted one: changed version staged as a new row flagged against the accepted transaction.
    expect(byName["Will accept"]).toMatchObject({
      amountCents: 450,
      duplicateConfidence: "likely",
    });
    expect(byName["Will accept"].duplicateOf.amountCents).toBe(400);

    bank().queue.push({
      added: [],
      modified: [],
      removedIds: ["m1", "m2"],
      nextCursor: "c3",
    });
    await sync(conn.id);
    const after = await call<any>("listStaged", {
      user: o2,
      params: { budgetId: o2.budgetId },
    });
    expect(
      after.body.items.find((x: any) => x.externalId === "m1"),
    ).toBeUndefined();
    const txs = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, o2.budgetId));
    expect(txs.some(t => t.externalId === "m2")).toBe(true);
  });

  it("an auth error sets needs_reauth; a transient error keeps status and hides secrets", async () => {
    const o3 = await createUser("err");
    const conn = await connect(o3, o3.budgetId, "p-err");
    bank().fail = new ProviderError("auth", "Plaid needs you to log in again");
    expect(await sync(conn.id)).toEqual({ status: "needs_reauth" });
    let [row] = await db()
      .select()
      .from(schema.bankConnections)
      .where(eq(schema.bankConnections.id, conn.id));
    expect(row?.status).toBe("needs_reauth");
    await db()
      .update(schema.bankConnections)
      .set({ status: "active" })
      .where(eq(schema.bankConnections.id, conn.id));
    bank().fail = new ProviderError("transient", "Could not reach Plaid");
    expect(await sync(conn.id)).toEqual({ status: "error" });
    [row] = await db()
      .select()
      .from(schema.bankConnections)
      .where(eq(schema.bankConnections.id, conn.id));
    expect(row?.status).toBe("active");
    expect(row?.lastError).toBe("Could not reach Plaid");
    expect(row?.lastError).not.toContain("p-err");
    bank().fail = null;
  });
});

describe("M5-API-6 to 10", () => {
  it("API-8 a disabled account stops staging", async () => {
    const u = await createUser("acct");
    const conn = await connect(u, u.budgetId, "p-acct");
    const off = conn.accounts.find(a => a.name === "Savings")!;
    const r = await call<any>("updateBankConnection", {
      user: u,
      params: { budgetId: u.budgetId, connectionId: conn.id },
      body: { accounts: [{ id: off.id, enabled: false }] },
    });
    expect(r.status).toBe(200);
    bank().queue.push({
      added: [
        fakeTx({ externalId: "s1", accountExternalId: "acc-1", name: "On" }),
        fakeTx({ externalId: "s2", accountExternalId: "acc-2", name: "Off" }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: null,
    });
    await sync(conn.id);
    const names = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
      })
    ).body.items.map((x: any) => x.name);
    expect(names).toEqual(["On"]);
  });

  it("API-9 disconnect calls the provider, deletes the connection and pending rows, keeps accepted transactions", async () => {
    const u = await createUser("disc");
    const conn = await connect(u, u.budgetId, "p-disc");
    bank().queue.push({
      added: [
        fakeTx({ externalId: "d1", name: "Keep" }),
        fakeTx({ externalId: "d2", name: "Drop", amountCents: 999 }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: null,
    });
    await sync(conn.id);
    const rows = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
      })
    ).body.items;
    await call("acceptStaged", {
      user: u,
      params: { budgetId: u.budgetId },
      body: { items: [{ id: rows.find((x: any) => x.name === "Keep").id }] },
    });
    const r = await call("deleteBankConnection", {
      user: u,
      params: { budgetId: u.budgetId, connectionId: conn.id },
    });
    expect(r.status).toBe(204);
    expect(bank().disconnected.some(s => s.includes("p-disc"))).toBe(true);
    expect(
      await db()
        .select()
        .from(schema.bankConnections)
        .where(eq(schema.bankConnections.id, conn.id)),
    ).toHaveLength(0);
    const txs = await db()
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.budgetId, u.budgetId));
    const keep = txs.find(t => t.name === "Keep");
    expect(keep).toBeDefined();
    expect(keep?.bankAccountId).toBeNull();
    expect(
      (await queue(u.budgetId, "pending", u)).map(x => x.name),
    ).not.toContain("Drop");
  });

  it("API-10 a row pending at the bank cannot be accepted until a sync posts it", async () => {
    const u = await createUser("pend");
    const conn = await connect(u, u.budgetId, "p-pend");
    bank().queue.push({
      added: [fakeTx({ externalId: "pp", name: "Hold", pending: true })],
      modified: [],
      removedIds: [],
      nextCursor: null,
    });
    await sync(conn.id);
    const row = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
      })
    ).body.items[0];
    expect(row.pendingAtBank).toBe(true);
    const body = { items: [{ id: row.id }] };
    expect(
      (
        await call("acceptStaged", {
          user: u,
          params: { budgetId: u.budgetId },
          body,
        })
      ).status,
    ).toBe(409);
    bank().queue.push({
      added: [],
      modified: [fakeTx({ externalId: "pp", name: "Hold", pending: false })],
      removedIds: [],
      nextCursor: null,
    });
    await sync(conn.id);
    expect(
      (
        await call("acceptStaged", {
          user: u,
          params: { budgetId: u.budgetId },
          body,
        })
      ).status,
    ).toBe(200);
  });

  it("API-7 sync now twice within five minutes -> 429", async () => {
    const u = await createUser("rate");
    const conn = await connect(u, u.budgetId, "p-rate");
    const p = {
      user: u,
      params: { budgetId: u.budgetId, connectionId: conn.id },
    };
    expect((await call("syncBankConnection", p)).status).toBe(202);
    expect((await call("syncBankConnection", p)).status).toBe(429);
  });

  it("a likely duplicate of a manually entered expense is flagged", async () => {
    const u = await createUser("dupe");
    const cat = await seedCategory(u, u.budgetId, "Coffee");
    await seedTransaction(u, u.budgetId, {
      name: "Cafe Uno",
      categoryId: cat.id,
      amountCents: 500,
      date: "2026-11-05",
    });
    const conn = await connect(u, u.budgetId, "p-dupe");
    bank().queue.push({
      added: [
        fakeTx({
          externalId: "z1",
          name: "CAFE UNO",
          amountCents: 500,
          date: "2026-11-06",
        }),
      ],
      modified: [],
      removedIds: [],
      nextCursor: null,
    });
    await sync(conn.id);
    const row = (
      await call<any>("listStaged", {
        user: u,
        params: { budgetId: u.budgetId },
      })
    ).body.items[0];
    expect(row.duplicateConfidence).toBe("likely");
    expect(row.suggestedCategoryId).toBe(cat.id);
  });

  it("AZ-8 the sync job only writes rows for its own budget", async () => {
    const a = await createUser("iso-a");
    const b = await createUser("iso-b");
    const ca = await connect(a, a.budgetId, "p-iso-a");
    await connect(b, b.budgetId, "p-iso-b");
    const before = await snapshot(b.budgetId);
    bank().queue.push({
      added: [fakeTx({ externalId: "i1", name: "Only A" })],
      modified: [],
      removedIds: [],
      nextCursor: null,
    });
    await sync(ca.id);
    expect(await snapshot(b.budgetId)).toEqual(before);
    expect(await queue(a.budgetId, "pending", a)).toHaveLength(1);
  });
});

describe("M5-AZ links, secrets and webhook", () => {
  it("AZ-2 an editor cannot link, change, reauth or delete a connection (403)", async () => {
    const conn = await connect(owner, owner.budgetId, "p-az2");
    const p = { params: { budgetId: owner.budgetId, connectionId: conn.id } };
    expect(
      (
        await call("startBankLink", {
          user: editor,
          params: p.params,
          body: { provider: "plaid" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("completeBankLink", {
          user: editor,
          params: p.params,
          body: { provider: "plaid", publicToken: "x" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("updateBankConnection", {
          user: editor,
          ...p,
          body: { enabled: false },
        })
      ).status,
    ).toBe(403);
    expect((await call("startBankReauth", { user: editor, ...p })).status).toBe(
      403,
    );
    expect(
      (await call("deleteBankConnection", { user: editor, ...p })).status,
    ).toBe(403);
  });

  it("AZ-5 a connection from another budget under this path -> 404", async () => {
    const foreign = await connect(other, other.budgetId, "p-az5");
    const r = await call("deleteBankConnection", {
      user: owner,
      params: { budgetId: owner.budgetId, connectionId: foreign.id },
    });
    expect(r.status).toBe(404);
  });

  it("AZ-6 no response or log line contains the bank secret", async () => {
    const spy = vi.spyOn(console, "error");
    const info = vi.spyOn(console, "info");
    const conn = await connect(owner, owner.budgetId, "pub-LEAKCHECK");
    bank().fail = new ProviderError("transient", "Could not reach Plaid");
    await sync(conn.id);
    bank().fail = null;
    const out = [
      JSON.stringify(
        (
          await call<any>("listBankConnections", {
            user: owner,
            params: { budgetId: owner.budgetId },
          })
        ).body,
      ),
      JSON.stringify(
        (
          await call<any>("startBankReauth", {
            user: owner,
            params: { budgetId: owner.budgetId, connectionId: conn.id },
          })
        ).body,
      ),
      JSON.stringify(spy.mock.calls),
      JSON.stringify(info.mock.calls),
    ].join("\n");
    expect(out).not.toContain("LEAKCHECK");
    expect(out).not.toContain("fake-access-token");
    spy.mockRestore();
    info.mockRestore();
  });

  it("AZ-7 the webhook is 404 when disabled", async () => {
    const r = await call("plaidWebhook", { body: {} });
    expect(r.status).toBe(404);
  });

  it("providers endpoint reports availability only", async () => {
    const r = await call<any>("bankProviders", { user: owner });
    expect(r.body.encryptionConfigured).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/secret|key/i);
  });
});
