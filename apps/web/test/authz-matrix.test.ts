/**
 * The authz matrix (M1-AZ-1 to M1-AZ-8). It is generated from the endpoint registry in
 * packages/contract: every endpoint with a {budgetId} is exercised for each case, and
 * M1-AZ-7 fails if an endpoint has no row in SAMPLES.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  budgetScopedEndpoints,
  buildOpenApiDocument,
  endpoints,
  type EndpointId,
  type Role,
} from "@kash/contract";
import {
  PRESET_MAPPING,
  call,
  createBudgetFor,
  createUser,
  inviteAndAccept,
  seedAccount,
  seedCategory,
  seedPreset,
  seedStaged,
  seedTransaction,
  snapshot,
  type TestUser,
} from "./helpers";

interface Side {
  budgetId: string;
  categoryId: string;
  /** M10: a non-default account of the budget. */
  accountId: string;
  transactionId: string;
  /** A member of the budget other than the fixture owner/editor/viewer (for member endpoints). */
  userId: string;
  inviteId: string;
  /** A dashboard owned by the budget owner. */
  dashboardId: string;
  presetId: string;
  stagedId: string;
  batchId: string;
  connectionId: string;
  conversationId: string;
  proposalId: string;
}
interface World {
  A: Side;
  B: Side;
  owner: TestUser;
  editor: TestUser;
  viewer: TestUser;
  stranger: TestUser; // owner of budget B, no access to A
}

const csv = () => {
  const fd = new FormData();
  fd.set(
    "file",
    new File(["Description,Date,Amount\nCoffee,2026-11-05,3.50\n"], "x.csv", {
      type: "text/csv",
    }),
  );
  return fd;
};

interface Req {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  formData?: FormData;
}

/** A valid request for each budget-scoped endpoint, aimed at budget `side`. `child` picks whose child ids to use. */
const SAMPLES: Record<string, (side: Side, child: Side) => Req> = {
  getBudget: s => ({ params: { budgetId: s.budgetId } }),
  updateBudget: s => ({
    params: { budgetId: s.budgetId },
    body: { name: "Renamed" },
  }),
  deleteBudget: s => ({ params: { budgetId: s.budgetId } }),
  listCategories: s => ({ params: { budgetId: s.budgetId } }),
  createCategory: s => ({
    params: { budgetId: s.budgetId },
    body: { name: `New ${Math.random()}`, kind: "expense" },
  }),
  updateCategory: (s, c) => ({
    params: { budgetId: s.budgetId, categoryId: c.categoryId },
    body: { name: "Hacked" },
  }),
  deleteCategory: (s, c) => ({
    params: { budgetId: s.budgetId, categoryId: c.categoryId },
  }),
  listAccounts: s => ({ params: { budgetId: s.budgetId } }),
  createAccount: s => ({
    params: { budgetId: s.budgetId },
    body: {
      name: `Acct ${Math.random()}`,
      kind: "cash",
      openingDate: "2026-11-01",
    },
  }),
  updateAccount: (s, c) => ({
    params: { budgetId: s.budgetId, accountId: c.accountId },
    body: { name: `Renamed ${Math.random()}` },
  }),
  deleteAccount: (s, c) => ({
    params: { budgetId: s.budgetId, accountId: c.accountId },
  }),
  reportFunds: s => ({
    params: { budgetId: s.budgetId },
    query: { year: "2026" },
  }),
  reportLedger: s => ({
    params: { budgetId: s.budgetId },
    query: { from: "2026-11-01", to: "2026-11-30" },
  }),
  listTransactions: s => ({ params: { budgetId: s.budgetId } }),
  createTransactions: s => ({
    params: { budgetId: s.budgetId },
    body: {
      items: [
        { type: "expense", name: "X", amountCents: 100, date: "2026-11-05" },
      ],
    },
  }),
  getTransaction: (s, c) => ({
    params: { budgetId: s.budgetId, transactionId: c.transactionId },
  }),
  updateTransaction: (s, c) => ({
    params: { budgetId: s.budgetId, transactionId: c.transactionId },
    body: { name: "Hacked" },
  }),
  deleteTransaction: (s, c) => ({
    params: { budgetId: s.budgetId, transactionId: c.transactionId },
  }),
  reportSummary: s => ({
    params: { budgetId: s.budgetId },
    query: { from: "2026-11-01", to: "2026-11-30" },
  }),
  reportCompare: s => ({
    params: { budgetId: s.budgetId },
    query: {
      aFrom: "2026-10-01",
      aTo: "2026-10-31",
      bFrom: "2026-11-01",
      bTo: "2026-11-30",
    },
  }),
  listMembers: s => ({ params: { budgetId: s.budgetId } }),
  updateMember: (s, c) => ({
    params: { budgetId: s.budgetId, userId: c.userId },
    body: { role: "viewer" },
  }),
  removeMember: (s, c) => ({
    params: { budgetId: s.budgetId, userId: c.userId },
  }),
  transferOwnership: (s, c) => ({
    params: { budgetId: s.budgetId, userId: c.userId },
    body: { demoteSelf: false },
  }),
  listInvites: s => ({ params: { budgetId: s.budgetId } }),
  createInvite: s => ({
    params: { budgetId: s.budgetId },
    body: { email: `new-${Math.random()}@example.test`, role: "viewer" },
  }),
  revokeInvite: (s, c) => ({
    params: { budgetId: s.budgetId, inviteId: c.inviteId },
  }),
  resendInvite: (s, c) => ({
    params: { budgetId: s.budgetId, inviteId: c.inviteId },
  }),
  queryWidgets: s => ({
    params: { budgetId: s.budgetId },
    body: {
      queries: [
        { source: "transactions", groupBy: "category", measure: "sum" },
      ],
    },
  }),
  validateWidget: s => ({
    params: { budgetId: s.budgetId },
    body: {
      spec: {
        type: "stat",
        title: "T",
        query: { source: "transactions", groupBy: "none", measure: "sum" },
      },
    },
  }),
  listDashboards: s => ({ params: { budgetId: s.budgetId } }),
  createDashboard: s => ({
    params: { budgetId: s.budgetId },
    body: { name: `Board ${Math.random()}` },
  }),
  getDashboard: (s, c) => ({
    params: { budgetId: s.budgetId, dashboardId: c.dashboardId },
  }),
  replaceDashboard: (s, c) => ({
    params: { budgetId: s.budgetId, dashboardId: c.dashboardId },
    body: {
      name: "Renamed",
      isDefault: false,
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      doc: { version: 1, dateRange: { preset: "this_month" }, widgets: [] },
    },
  }),
  deleteDashboard: (s, c) => ({
    params: { budgetId: s.budgetId, dashboardId: c.dashboardId },
  }),
  listCategoryTargets: s => ({ params: { budgetId: s.budgetId } }),
  setCategoryTarget: (s, c) => ({
    params: { budgetId: s.budgetId, categoryId: c.categoryId },
    body: { amountCents: 5000 },
  }),
  deleteCategoryTarget: (s, c) => ({
    params: { budgetId: s.budgetId, categoryId: c.categoryId },
  }),
  importCsvPreview: s => ({
    params: { budgetId: s.budgetId },
    formData: csv(),
  }),
  listImportPresets: s => ({ params: { budgetId: s.budgetId } }),
  createImportPreset: s => ({
    params: { budgetId: s.budgetId },
    body: { name: `Preset ${Math.random()}`, mapping: PRESET_MAPPING },
  }),
  updateImportPreset: (s, c) => ({
    params: { budgetId: s.budgetId, presetId: c.presetId },
    body: { name: "Renamed preset" },
  }),
  deleteImportPreset: (s, c) => ({
    params: { budgetId: s.budgetId, presetId: c.presetId },
  }),
  analyzeCsv: s => ({ params: { budgetId: s.budgetId }, formData: csv() }),
  stageCsv: s => {
    const fd = csv();
    fd.set("presetId", "generic-single-amount");
    return { params: { budgetId: s.budgetId }, formData: fd };
  },
  listStaged: s => ({ params: { budgetId: s.budgetId } }),
  updateStaged: (s, c) => ({
    params: { budgetId: s.budgetId, stagedId: c.stagedId },
    body: { name: "Edited" },
  }),
  acceptStaged: (s, c) => ({
    params: { budgetId: s.budgetId },
    body: { items: [{ id: c.stagedId }] },
  }),
  dismissStaged: (s, c) => ({
    params: { budgetId: s.budgetId },
    body: { ids: [c.stagedId] },
  }),
  listBankConnections: s => ({ params: { budgetId: s.budgetId } }),
  startBankLink: s => ({
    params: { budgetId: s.budgetId },
    body: { provider: "plaid" },
  }),
  completeBankLink: s => ({
    params: { budgetId: s.budgetId },
    body: { provider: "simplefin", setupToken: "tok" },
  }),
  updateBankConnection: (s, c) => ({
    params: { budgetId: s.budgetId, connectionId: c.connectionId },
    body: { enabled: true },
  }),
  syncBankConnection: (s, c) => ({
    params: { budgetId: s.budgetId, connectionId: c.connectionId },
  }),
  startBankReauth: (s, c) => ({
    params: { budgetId: s.budgetId, connectionId: c.connectionId },
  }),
  deleteBankConnection: (s, c) => ({
    params: { budgetId: s.budgetId, connectionId: c.connectionId },
  }),
  listConversations: s => ({ params: { budgetId: s.budgetId } }),
  createConversation: s => ({ params: { budgetId: s.budgetId } }),
  getConversation: (s, c) => ({
    params: { budgetId: s.budgetId, conversationId: c.conversationId },
  }),
  deleteConversation: (s, c) => ({
    params: { budgetId: s.budgetId, conversationId: c.conversationId },
  }),
  sendMessage: (s, c) => ({
    params: { budgetId: s.budgetId, conversationId: c.conversationId },
    body: { content: "hello" },
  }),
  listProposals: s => ({ params: { budgetId: s.budgetId } }),
  getProposal: (s, c) => ({
    params: { budgetId: s.budgetId, proposalId: c.proposalId },
  }),
  createProposal: s => ({
    params: { budgetId: s.budgetId },
    body: {
      summary: "Add a coffee",
      operations: [
        {
          op: "transaction.create",
          data: {
            type: "expense",
            name: "Coffee",
            amountCents: 350,
            date: "2026-11-05",
          },
        },
      ],
    },
  }),
  approveProposal: (s, c) => ({
    params: { budgetId: s.budgetId, proposalId: c.proposalId },
    body: {},
  }),
  rejectProposal: (s, c) => ({
    params: { budgetId: s.budgetId, proposalId: c.proposalId },
  }),
  listAgentAudit: s => ({ params: { budgetId: s.budgetId } }),
  listImportBatches: s => ({ params: { budgetId: s.budgetId } }),
  discardImportBatch: (s, c) => ({
    params: { budgetId: s.budgetId, batchId: c.batchId },
  }),
};

const MIN_ROLE: Record<string, Role> = Object.fromEntries(
  budgetScopedEndpoints.map(e => [e.id, e.access as Role]),
);

let w: World;

beforeAll(async () => {
  const [owner, editor, viewer, stranger] = await Promise.all([
    createUser("owner"),
    createUser("editor"),
    createUser("viewer"),
    createUser("stranger"),
  ]);
  const spare = await createUser("spare");
  // A second budget so the owner can delete the first.
  await createBudgetFor(owner, "Spare");
  const budgetA = owner.budgetId;
  const budgetB = stranger.budgetId;
  // M4-AZ-6: the roles come from real invites, not from rows written by the test.
  await inviteAndAccept(owner, budgetA, editor, "editor");
  await inviteAndAccept(owner, budgetA, viewer, "viewer");
  await inviteAndAccept(owner, budgetA, spare, "viewer");
  const side = async (
    u: TestUser,
    budgetId: string,
    userId: string,
  ): Promise<Side> => {
    const cat = await seedCategory(u, budgetId, "Groceries");
    const acct = await seedAccount(u, budgetId, { name: "Savings" });
    const tx = await seedTransaction(u, budgetId, {
      name: "Seed",
      categoryId: cat.id,
    });
    const inv = await call<{ invite: { id: string } }>("createInvite", {
      user: u,
      params: { budgetId },
      body: { email: `pending-${Math.random()}@example.test`, role: "viewer" },
    });
    const dash = await call<{ id: string }>("createDashboard", {
      user: u,
      params: { budgetId },
      body: { name: "Fixture board" },
    });
    const conn = await call<{ id: string }>("completeBankLink", {
      user: u,
      params: { budgetId },
      body: { provider: "plaid", publicToken: "pub" },
    });
    const conv = await call<{ id: string }>("createConversation", {
      user: u,
      params: { budgetId },
    });
    const prop = await call<{ id: string }>("createProposal", {
      user: u,
      params: { budgetId },
      body: {
        summary: "Fixture",
        operations: [{ op: "category.create", data: { name: "Fixture cat" } }],
      },
    });
    const preset = await seedPreset(budgetId);
    const st = await seedStaged(budgetId);
    return {
      conversationId: conv.body.id,
      proposalId: prop.body.id,
      connectionId: conn.body.id,
      presetId: preset.id,
      stagedId: st.stagedId,
      batchId: st.batchId,
      budgetId,
      categoryId: cat.id,
      accountId: acct.id,
      transactionId: tx.id,
      userId,
      inviteId: inv.body.invite.id,
      dashboardId: dash.body.id,
    };
  };
  w = {
    owner,
    editor,
    viewer,
    stranger,
    A: await side(owner, budgetA, spare.id),
    B: await side(stranger, budgetB, stranger.id),
  };
});

const requestFor = (id: EndpointId, side: Side, child: Side): Req => {
  const make = SAMPLES[id];
  if (!make) throw new Error(`no sample for ${id}`);
  return make(side, child);
};

describe("M1-AZ-7 every endpoint is in the matrix", () => {
  it("has a SAMPLES row for every budget-scoped endpoint in the OpenAPI document", () => {
    const doc = buildOpenApiDocument() as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const scoped = Object.entries(doc.paths)
      .filter(([path]) => path.includes("{budgetId}"))
      .flatMap(([, ops]) => Object.values(ops).map(o => o.operationId));
    expect(scoped.length).toBeGreaterThan(0);
    for (const id of scoped)
      expect(
        SAMPLES[id],
        `endpoint ${id} has no row in the authz matrix`,
      ).toBeDefined();
    expect(Object.keys(SAMPLES).sort()).toEqual([...scoped].sort());
  });
});

describe.each(budgetScopedEndpoints.map(e => [e.id, e] as const))(
  "authz matrix: %s",
  (id, def) => {
    const minRole = MIN_ROLE[id] as Role;

    it("M1-AZ-1 no session -> 401", async () => {
      const before = await snapshot(w.A.budgetId);
      const r = await call(id, { ...requestFor(id, w.A, w.A) });
      expect(r.status).toBe(401);
      expect(r.body).toMatchObject({ error: { code: "unauthenticated" } });
      expect(await snapshot(w.A.budgetId)).toEqual(before);
    });

    it("M1-AZ-2 non-member of the target budget -> 404 and nothing changes", async () => {
      const before = await snapshot(w.A.budgetId);
      const r = await call(id, {
        user: w.stranger,
        ...requestFor(id, w.A, w.A),
      });
      expect(r.status).toBe(404);
      expect(r.body).toMatchObject({ error: { code: "not_found" } });
      expect(await snapshot(w.A.budgetId)).toEqual(before);
    });

    it("M1-AZ-2 a malformed or unknown budget id -> 404", async () => {
      const r = await call(id, {
        user: w.owner,
        ...requestFor(
          id,
          { ...w.A, budgetId: "00000000-0000-4000-8000-000000000000" },
          w.A,
        ),
      });
      expect(r.status).toBe(404);
    });

    if (minRole === "editor" || minRole === "owner") {
      it("M1-AZ-3 a viewer -> 403 and nothing changes", async () => {
        const before = await snapshot(w.A.budgetId);
        const r = await call(id, {
          user: w.viewer,
          ...requestFor(id, w.A, w.A),
        });
        expect(r.status).toBe(403);
        expect(r.body).toMatchObject({ error: { code: "forbidden" } });
        expect(await snapshot(w.A.budgetId)).toEqual(before);
      });
    }

    if (minRole === "owner") {
      it("M1-AZ-4 an editor -> 403 and nothing changes", async () => {
        const before = await snapshot(w.A.budgetId);
        const r = await call(id, {
          user: w.editor,
          ...requestFor(id, w.A, w.A),
        });
        expect(r.status).toBe(403);
        expect(await snapshot(w.A.budgetId)).toEqual(before);
      });
    }

    if ("childParam" in def) {
      it("M1-AZ-5 a child id from another budget -> 404 and the other budget is unchanged", async () => {
        // The owner of A passes every role check, so only the child id is foreign for this request.
        const [beforeA, beforeB] = await Promise.all([
          snapshot(w.A.budgetId),
          snapshot(w.B.budgetId),
        ]);
        const r = await call(id, {
          user: w.owner,
          ...requestFor(id, w.A, w.B),
        });
        expect(r.status).toBe(404);
        expect(await snapshot(w.B.budgetId)).toEqual(beforeB);
        expect(await snapshot(w.A.budgetId)).toEqual(beforeA);
      });
    }

    it("the minimum role is allowed (control)", async () => {
      let user = { viewer: w.viewer, editor: w.editor, owner: w.owner }[
        minRole
      ];
      // deleteBudget would remove the fixture budget, so only check it passes authorization here.
      if (id === "deleteBudget") return;
      // Destructive controls get a fresh child so later tests still find the fixture rows.
      let child = w.A;
      if (id === "deleteCategory")
        child = {
          ...w.A,
          categoryId: (
            await seedCategory(w.owner, w.A.budgetId, `Temp ${Math.random()}`)
          ).id,
        };
      if (id === "deleteTransaction")
        child = {
          ...w.A,
          transactionId: (await seedTransaction(w.owner, w.A.budgetId, {})).id,
        };
      // Member and invite endpoints act on a fresh target so later tests keep their fixtures.
      if (["updateMember", "transferOwnership", "removeMember"].includes(id)) {
        const fresh = await createUser("fresh");
        await inviteAndAccept(w.owner, w.A.budgetId, fresh, "viewer");
        child = { ...w.A, userId: fresh.id };
        // Anyone may remove themselves, which is the minimum-role case for removeMember.
        if (id === "removeMember") user = fresh;
      }
      // Dashboards are personal: the acting user needs one of their own.
      if (
        ["getDashboard", "replaceDashboard", "deleteDashboard"].includes(id)
      ) {
        const own = await call<{ id: string }>("createDashboard", {
          user,
          params: { budgetId: w.A.budgetId },
          body: { name: `Control ${Math.random()}` },
        });
        child = { ...w.A, dashboardId: own.body.id };
      }
      if (["syncBankConnection", "deleteBankConnection"].includes(id)) {
        const fresh = await call<{ id: string }>("completeBankLink", {
          user: w.owner,
          params: { budgetId: w.A.budgetId },
          body: { provider: "plaid", publicToken: `p${Math.random()}` },
        });
        child = { ...w.A, connectionId: fresh.body.id };
      }
      // Conversations are personal, like dashboards.
      if (
        ["getConversation", "deleteConversation", "sendMessage"].includes(id)
      ) {
        const own = await call<{ id: string }>("createConversation", {
          user,
          params: { budgetId: w.A.budgetId },
        });
        child = { ...w.A, conversationId: own.body.id };
      }
      if (["getProposal", "approveProposal", "rejectProposal"].includes(id)) {
        const fresh = await call<{ id: string }>("createProposal", {
          user: w.owner,
          params: { budgetId: w.A.budgetId },
          body: {
            summary: "Control",
            operations: [
              { op: "category.create", data: { name: `Ctl ${Math.random()}` } },
            ],
          },
        });
        child = { ...w.A, proposalId: fresh.body.id };
      }
      if (id === "deleteAccount")
        child = {
          ...w.A,
          accountId: (await seedAccount(w.owner, w.A.budgetId)).id,
        };
      if (id === "deleteImportPreset")
        child = { ...w.A, presetId: (await seedPreset(w.A.budgetId)).id };
      if (["updateStaged", "acceptStaged", "dismissStaged"].includes(id))
        child = { ...w.A, ...(await seedStaged(w.A.budgetId)) };
      if (id === "discardImportBatch")
        child = { ...w.A, ...(await seedStaged(w.A.budgetId)) };
      if (id === "revokeInvite" || id === "resendInvite") {
        const inv = await call<{ invite: { id: string } }>("createInvite", {
          user: w.owner,
          params: { budgetId: w.A.budgetId },
          body: { email: `ctl-${Math.random()}@example.test`, role: "viewer" },
        });
        child = { ...w.A, inviteId: inv.body.invite.id };
      }
      const r = await call(id, { user, ...requestFor(id, w.A, child) });
      expect(r.status, JSON.stringify(r.body)).toBe(def.success.status);
    });
  },
);

describe("M1-AZ-6 foreign categoryId in a body -> 422, nothing written", () => {
  it("create", async () => {
    const before = await snapshot(w.A.budgetId);
    const r = await call("createTransactions", {
      user: w.editor,
      params: { budgetId: w.A.budgetId },
      body: {
        items: [
          {
            type: "expense",
            name: "X",
            amountCents: 100,
            date: "2026-11-05",
            categoryId: w.B.categoryId,
          },
        ],
      },
    });
    expect(r.status).toBe(422);
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });

  it("update", async () => {
    const before = await snapshot(w.A.budgetId);
    const r = await call("updateTransaction", {
      user: w.editor,
      params: { budgetId: w.A.budgetId, transactionId: w.A.transactionId },
      body: { categoryId: w.B.categoryId },
    });
    expect(r.status).toBe(422);
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });
});

describe("M10-AZ-1 an account from another budget in a body -> 422, nothing written", () => {
  const expectForeignAccount = (r: { status: number; body: unknown }) => {
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(JSON.stringify(r.body)).toMatch(
      /[Uu]nknown (transaction, category, )?account/,
    );
  };
  const tx = (over: object) => ({
    type: "expense",
    name: "X",
    amountCents: 100,
    date: "2026-11-05",
    ...over,
  });
  it.each([
    ["createTransactions accountId", () => ({ accountId: w.B.accountId })],
    [
      "createTransactions toAccountId",
      () => ({ type: "transfer", toAccountId: w.B.accountId }),
    ],
  ])("%s", async (_n, over) => {
    const before = await snapshot(w.A.budgetId);
    const r = await call("createTransactions", {
      user: w.editor,
      params: { budgetId: w.A.budgetId },
      body: { items: [tx(over())] },
    });
    expectForeignAccount(r);
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });

  it("updateTransaction accountId and toAccountId", async () => {
    const before = await snapshot(w.A.budgetId);
    for (const body of [
      { accountId: w.B.accountId },
      { type: "transfer", toAccountId: w.B.accountId },
    ]) {
      const r = await call("updateTransaction", {
        user: w.editor,
        params: { budgetId: w.A.budgetId, transactionId: w.A.transactionId },
        body,
      });
      expectForeignAccount(r);
    }
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });

  it("stageCsv, updateStaged, acceptStaged and updateBankConnection", async () => {
    const before = await snapshot(w.A.budgetId);
    const fd = csv();
    fd.set("presetId", "generic-single-amount");
    fd.set("accountId", w.B.accountId);
    expectForeignAccount(
      await call("stageCsv", {
        user: w.editor,
        params: { budgetId: w.A.budgetId },
        formData: fd,
      }),
    );
    expectForeignAccount(
      await call("updateStaged", {
        user: w.editor,
        params: { budgetId: w.A.budgetId, stagedId: w.A.stagedId },
        body: { accountId: w.B.accountId },
      }),
    );
    expectForeignAccount(
      await call("acceptStaged", {
        user: w.editor,
        params: { budgetId: w.A.budgetId },
        body: {
          items: [{ id: w.A.stagedId, transferAccountId: w.B.accountId }],
        },
      }),
    );
    const conn = await call<{ accounts: { id: string; enabled: boolean }[] }>(
      "listBankConnections",
      { user: w.owner, params: { budgetId: w.A.budgetId } },
    );
    const bank = (
      conn.body as unknown as {
        items: { id: string; accounts: { id: string }[] }[];
      }
    ).items.find(c => c.id === w.A.connectionId);
    expect(bank?.accounts.length).toBeGreaterThan(0);
    expectForeignAccount(
      await call("updateBankConnection", {
        user: w.owner,
        params: { budgetId: w.A.budgetId, connectionId: w.A.connectionId },
        body: {
          accounts: [
            {
              id: bank?.accounts[0]?.id,
              enabled: true,
              accountId: w.B.accountId,
            },
          ],
        },
      }),
    );
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });

  it("a proposal naming another budget's account is refused", async () => {
    const before = await snapshot(w.A.budgetId);
    const r = await call("createProposal", {
      user: w.editor,
      params: { budgetId: w.A.budgetId },
      body: {
        summary: "Move money",
        operations: [
          {
            op: "transaction.create",
            data: tx({ type: "transfer", toAccountId: w.B.accountId }),
          },
        ],
      },
    });
    expectForeignAccount(r);
    expect(await snapshot(w.A.budgetId)).toEqual(before);
  });
});

describe("M1-AZ-8 lists never include another user's budget", () => {
  it("GET /budgets and GET /me", async () => {
    const list = await call<{ items: { id: string }[] }>("listBudgets", {
      user: w.stranger,
    });
    expect(list.body.items.map(b => b.id)).toEqual([w.B.budgetId]);
    const me = await call<{ budgets: { id: string }[] }>("me", {
      user: w.stranger,
    });
    expect(me.body.budgets.map(b => b.id)).toEqual([w.B.budgetId]);
    const ownerList = await call<{ items: { id: string }[] }>("listBudgets", {
      user: w.owner,
    });
    expect(ownerList.body.items.map(b => b.id)).not.toContain(w.B.budgetId);
  });

  it("non-budget endpoints require a session", async () => {
    for (const id of ["me", "listBudgets", "createBudget"] as const) {
      const r = await call(id, {
        body: id === "createBudget" ? { name: "No" } : undefined,
      });
      expect(r.status).toBe(401);
    }
    expect(
      endpoints.filter(e => !e.path.includes("{budgetId}")).map(e => e.id),
    ).toEqual(
      expect.arrayContaining(["health", "me", "listBudgets", "createBudget"]),
    );
  });
});
