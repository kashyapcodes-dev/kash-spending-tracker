/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
/** Savings funds (issue 21, ADR-0019): linking a category to the account that pays for it. */
import { describe, expect, it } from "vitest";
import {
  call,
  createBudgetFor,
  createUser,
  inviteAndAccept,
  seedAccount,
  seedCategory,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

const patch = (
  u: TestUser,
  categoryId: string,
  body: object,
  budgetId = u.budgetId,
) =>
  call<any>("updateCategory", {
    user: u,
    params: { budgetId, categoryId },
    body,
  });

const link = (u: TestUser, categoryId: string, accountId: string) =>
  patch(u, categoryId, { fund: { accountId } });

const fundOf = async (u: TestUser, categoryId: string) =>
  (
    await call<any>("listCategories", {
      user: u,
      params: { budgetId: u.budgetId },
    })
  ).body.items.find((c: any) => c.id === categoryId)?.fund;

const updateAccount = (u: TestUser, accountId: string, body: object) =>
  call<any>("updateAccount", {
    user: u,
    params: { budgetId: u.budgetId, accountId },
    body,
  });

async function setup(label: string) {
  const u = await createUser(label);
  const travel = await seedCategory(u, u.budgetId, "Travel");
  const savings = await seedAccount(u, u.budgetId, {
    name: "Travel savings",
    openingDate: "2026-01-01",
  });
  return { u, travel, savings };
}

describe("AC-1 link a category to its fund account", () => {
  it.each(["savings", "checking", "cash"] as const)(
    "links a %s account; the start date defaults to the opening date",
    async kind => {
      const { u, travel } = await setup(`fund-${kind}`);
      const account = await seedAccount(u, u.budgetId, {
        kind,
        openingDate: "2026-03-07",
      });
      expect(travel.fund).toBeNull();
      const r = await link(u, travel.id, account.id);
      expect(r.status).toBe(200);
      const fund = { accountId: account.id, startDate: "2026-03-07" };
      expect(r.body.fund).toEqual(fund);
      expect(await fundOf(u, travel.id)).toEqual(fund);
    },
  );

  it("saves a chosen start date, changes it, and leaves the link alone otherwise", async () => {
    const { u, travel, savings } = await setup("fund-date");
    const fund = { accountId: savings.id, startDate: "2026-06-15" };
    const r = await patch(u, travel.id, { fund });
    expect(r.body.fund).toEqual(fund);
    const renamed = await patch(u, travel.id, { name: "Trips" });
    expect(renamed.body).toMatchObject({ name: "Trips", fund });
    const moved = await patch(u, travel.id, {
      fund: { accountId: savings.id, startDate: "2026-01-01" },
    });
    expect(moved.body.fund.startDate).toBe("2026-01-01");
  });

  it("does not count the link as a transaction", async () => {
    const { u, travel, savings } = await setup("fund-count");
    await seedTransaction(u, u.budgetId, { categoryId: travel.id });
    const r = await link(u, travel.id, savings.id);
    expect(r.body.transactionCount).toBe(1);
  });
});

describe("AC-17 refusals change nothing", () => {
  const refused = async (
    u: TestUser,
    categoryId: string,
    accountId: string,
    status: number,
  ) => {
    const before = await snapshot(u.budgetId);
    const r = await patch(u, categoryId, {
      name: "Renamed by a refused request",
      fund: { accountId },
    });
    expect(r.status).toBe(status);
    expect(await snapshot(u.budgetId)).toEqual(before);
  };

  it("a credit account", async () => {
    const { u, travel } = await setup("fund-credit");
    const card = await seedAccount(u, u.budgetId, { kind: "credit" });
    await refused(u, travel.id, card.id, 422);
  });

  it("an account of another budget", async () => {
    const { u, travel } = await setup("fund-foreign");
    const other = await createBudgetFor(u);
    const theirs = await seedAccount(u, other.id);
    await refused(u, travel.id, theirs.id, 422);
  });

  it("an inactive account", async () => {
    const { u, travel, savings } = await setup("fund-inactive");
    await updateAccount(u, savings.id, { isActive: false });
    await refused(u, travel.id, savings.id, 422);
  });

  it("an income category", async () => {
    const { u, savings } = await setup("fund-income");
    const pay = await seedCategory(u, u.budgetId, "Pay", "income");
    await refused(u, pay.id, savings.id, 422);
  });

  it("an account that already funds another category", async () => {
    const { u, travel, savings } = await setup("fund-taken");
    await link(u, travel.id, savings.id);
    const car = await seedCategory(u, u.budgetId, "Car");
    await refused(u, car.id, savings.id, 409);
  });

  it("a linked account cannot become a credit account", async () => {
    const { u, travel, savings } = await setup("fund-to-credit");
    await link(u, travel.id, savings.id);
    const before = await snapshot(u.budgetId);
    const r = await updateAccount(u, savings.id, {
      name: "Card",
      kind: "credit",
    });
    expect(r.status).toBe(409);
    expect(await snapshot(u.budgetId)).toEqual(before);
    expect(
      (await updateAccount(u, savings.id, { kind: "checking" })).status,
    ).toBe(200);
    await patch(u, travel.id, { fund: null });
    expect(
      (await updateAccount(u, savings.id, { kind: "credit" })).status,
    ).toBe(200);
  });
});

describe("AC-18 unlink, relink and deletes", () => {
  const money = async (u: TestUser) => {
    const s = await snapshot(u.budgetId);
    return { transactions: s.transactions, accounts: s.accounts };
  };

  it("unlinking and relinking leave transactions and accounts as they were", async () => {
    const { u, travel, savings } = await setup("fund-unlink");
    await seedTransaction(u, u.budgetId, {
      categoryId: travel.id,
      accountId: savings.id,
    });
    const before = await money(u);
    await link(u, travel.id, savings.id);
    const unlinked = await patch(u, travel.id, { fund: null });
    expect(unlinked.body.fund).toBeNull();
    expect(await fundOf(u, travel.id)).toBeNull();
    expect((await link(u, travel.id, savings.id)).body.fund).not.toBeNull();
    expect(await money(u)).toEqual(before);
  });

  it("linking another account replaces the link and frees the old account", async () => {
    const { u, travel, savings } = await setup("fund-relink");
    const other = await seedAccount(u, u.budgetId);
    await link(u, travel.id, savings.id);
    expect((await link(u, travel.id, other.id)).body.fund.accountId).toBe(
      other.id,
    );
    const car = await seedCategory(u, u.budgetId, "Car");
    expect((await link(u, car.id, savings.id)).status).toBe(200);
  });

  it("deleting the category or the account removes the link", async () => {
    const { u, travel, savings } = await setup("fund-delete");
    await link(u, travel.id, savings.id);
    await call("deleteCategory", {
      user: u,
      params: { budgetId: u.budgetId, categoryId: travel.id },
    });
    const car = await seedCategory(u, u.budgetId, "Car");
    expect((await link(u, car.id, savings.id)).status).toBe(200);
    const gone = await call("deleteAccount", {
      user: u,
      params: { budgetId: u.budgetId, accountId: savings.id },
    });
    expect(gone.status).toBe(204);
    expect(await fundOf(u, car.id)).toBeNull();
  });

  it("deactivating the account keeps the link, and its start date can still change", async () => {
    const { u, travel, savings } = await setup("fund-deactivate");
    await link(u, travel.id, savings.id);
    await updateAccount(u, savings.id, { isActive: false });
    expect(await fundOf(u, travel.id)).toMatchObject({ accountId: savings.id });
    const r = await patch(u, travel.id, {
      fund: { accountId: savings.id, startDate: "2026-02-01" },
    });
    expect(r.status).toBe(200);
    expect(r.body.fund.startDate).toBe("2026-02-01");
  });
});

describe("AC-19 authorization of the category PATCH with a fund", () => {
  it("a non-member gets 404 and a viewer 403, with nothing changed", async () => {
    const { u, travel, savings } = await setup("fund-authz");
    const outsider = await createUser("fund-outsider");
    const viewer = await createUser("fund-viewer");
    await inviteAndAccept(u, u.budgetId, viewer, "viewer");
    const before = await snapshot(u.budgetId);
    for (const fund of [{ accountId: savings.id }, null]) {
      const body = { fund };
      expect((await patch(outsider, travel.id, body, u.budgetId)).status).toBe(
        404,
      );
      expect((await patch(viewer, travel.id, body, u.budgetId)).status).toBe(
        403,
      );
    }
    expect(await snapshot(u.budgetId)).toEqual(before);
  });
});
