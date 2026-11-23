/* eslint-disable @typescript-eslint/no-explicit-any -- tests read loosely typed JSON; responses are validated against the contract in `call` */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createServices } from "@kash/core";
import { schema } from "@kash/db";
import {
  call,
  container,
  createUser,
  db,
  inviteAndAccept,
  memberRole,
  seedTransaction,
  snapshot,
  tokenOf,
  type TestUser,
} from "./helpers";

const create = (
  owner: TestUser,
  budgetId: string,
  email: string,
  role = "editor",
) =>
  call<any>("createInvite", {
    user: owner,
    params: { budgetId },
    body: { email, role },
  });

const members = async (owner: TestUser, budgetId: string) =>
  (
    await call<{ items: { userId: string; role: string }[] }>("listMembers", {
      user: owner,
      params: { budgetId },
    })
  ).body.items;

async function expire(inviteId: string) {
  await db()
    .update(schema.budgetInvites)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(schema.budgetInvites.id, inviteId));
}

describe("M4-API-1 invite lifecycle", () => {
  it("create -> preview -> accept -> member with the invited role; the token is single use", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    const created = await create(owner, owner.budgetId, guest.email, "viewer");
    expect(created.status).toBe(201);
    expect(created.body.emailSent).toBe(false);
    const token = tokenOf(created.body.inviteUrl);
    expect(created.body.inviteUrl).toBe(
      `http://localhost:3000/invite/${token}`,
    );

    const preview = await call<any>("previewInvite", { params: { token } });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      role: "viewer",
      usable: true,
      inviterName: "owner",
    });
    expect(preview.body.emailMasked).toMatch(/^g\*\*\*@example\.test$/);
    expect(JSON.stringify(preview.body)).not.toContain(guest.email);

    const accepted = await call<any>("acceptInvite", {
      user: guest,
      params: { token },
    });
    expect(accepted.body).toEqual({ budgetId: owner.budgetId });
    const list = await members(owner, owner.budgetId);
    expect(list.find(m => m.userId === guest.id)?.role).toBe("viewer");
    expect(
      (
        await call<any>("listInvites", {
          user: owner,
          params: { budgetId: owner.budgetId },
        })
      ).body.items,
    ).toEqual([]);
    const [row] = await db()
      .select()
      .from(schema.budgetInvites)
      .where(eq(schema.budgetInvites.id, created.body.invite.id));
    expect(row?.acceptedAt).not.toBeNull();
    expect(row?.acceptedBy).toBe(guest.id);

    expect(
      (await call("acceptInvite", { user: guest, params: { token } })).status,
    ).toBe(404);
    expect((await call("previewInvite", { params: { token } })).status).toBe(
      404,
    );
  });

  it("accepting when already a member keeps the existing role", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    const created = await create(owner, owner.budgetId, guest.email, "viewer");
    // The guest becomes an editor by another route before using the invite.
    await db()
      .insert(schema.budgetMembers)
      .values({ budgetId: owner.budgetId, userId: guest.id, role: "editor" });
    const r = await call("acceptInvite", {
      user: guest,
      params: { token: tokenOf(created.body.inviteUrl) },
    });
    expect(r.status).toBe(200);
    expect(await memberRole(owner.budgetId, guest.id)).toBe("editor");
  });

  it("matches the invited address case-insensitively", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    const created = await create(
      owner,
      owner.budgetId,
      guest.email.toUpperCase(),
    );
    expect(created.body.invite.email).toBe(guest.email);
    expect(
      (
        await call("acceptInvite", {
          user: guest,
          params: { token: tokenOf(created.body.inviteUrl) },
        })
      ).status,
    ).toBe(200);
  });
});

describe("M4-API-2/3 expired and revoked invites", () => {
  it("an expired invite cannot be accepted; resend issues a new token and kills the old one", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    const created = await create(owner, owner.budgetId, guest.email);
    const oldToken = tokenOf(created.body.inviteUrl);
    await expire(created.body.invite.id);
    expect(
      (await call("previewInvite", { params: { token: oldToken } })).status,
    ).toBe(404);
    expect(
      (await call("acceptInvite", { user: guest, params: { token: oldToken } }))
        .status,
    ).toBe(404);

    const resent = await call<any>("resendInvite", {
      user: owner,
      params: { budgetId: owner.budgetId, inviteId: created.body.invite.id },
    });
    expect(resent.status).toBe(200);
    const newToken = tokenOf(resent.body.inviteUrl);
    expect(newToken).not.toBe(oldToken);
    expect(new Date(resent.body.invite.expiresAt).getTime()).toBeGreaterThan(
      Date.now(),
    );
    expect(
      (await call("acceptInvite", { user: guest, params: { token: oldToken } }))
        .status,
    ).toBe(404);
    expect(
      (await call("acceptInvite", { user: guest, params: { token: newToken } }))
        .status,
    ).toBe(200);
  });

  it("an expired pending invite does not block a new invite for the same address", async () => {
    const owner = await createUser("owner");
    const created = await create(owner, owner.budgetId, "late@example.test");
    await expire(created.body.invite.id);
    expect(
      (await create(owner, owner.budgetId, "late@example.test")).status,
    ).toBe(201);
  });

  it("a revoked invite cannot be accepted or previewed, and can be re-issued", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    const created = await create(owner, owner.budgetId, guest.email);
    const token = tokenOf(created.body.inviteUrl);
    const r = await call("revokeInvite", {
      user: owner,
      params: { budgetId: owner.budgetId, inviteId: created.body.invite.id },
    });
    expect(r.status).toBe(204);
    expect(
      (await call("acceptInvite", { user: guest, params: { token } })).status,
    ).toBe(404);
    expect((await call("previewInvite", { params: { token } })).status).toBe(
      404,
    );
    expect((await create(owner, owner.budgetId, guest.email)).status).toBe(201);
  });
});

describe("M4-API-4 duplicates", () => {
  it("a second pending invite, or inviting an existing member, is 409", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    expect(
      (await create(owner, owner.budgetId, "dup@example.test")).status,
    ).toBe(201);
    expect(
      (await create(owner, owner.budgetId, "DUP@example.test")).status,
    ).toBe(409);
    await inviteAndAccept(owner, owner.budgetId, guest, "viewer");
    expect((await create(owner, owner.budgetId, guest.email)).status).toBe(409);
    expect((await create(owner, owner.budgetId, owner.email)).status).toBe(409);
  });

  it("ownership cannot be invited", async () => {
    const owner = await createUser("owner");
    expect(
      (await create(owner, owner.budgetId, "x@example.test", "owner")).status,
    ).toBe(422);
  });
});

describe("M4-API-5 only the hash is stored", () => {
  it("the raw token appears nowhere in the row", async () => {
    const owner = await createUser("owner");
    const created = await create(owner, owner.budgetId, "hash@example.test");
    const token = tokenOf(created.body.inviteUrl);
    const [row] = await db()
      .select()
      .from(schema.budgetInvites)
      .where(eq(schema.budgetInvites.id, created.body.invite.id));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.tokenHash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
    // Nor does the pending list return it.
    const list = await call<any>("listInvites", {
      user: owner,
      params: { budgetId: owner.budgetId },
    });
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(created.body.invite).not.toHaveProperty("tokenHash");
  });
});

describe("M4-API-6 the last owner", () => {
  it("cannot be demoted, removed or leave; transfer with demoteSelf leaves exactly one owner", async () => {
    const owner = await createUser("owner");
    const partner = await createUser("partner");
    await inviteAndAccept(owner, owner.budgetId, partner, "editor");
    const p = { budgetId: owner.budgetId, userId: owner.id };

    expect(
      (
        await call("updateMember", {
          user: owner,
          params: p,
          body: { role: "editor" },
        })
      ).status,
    ).toBe(409);
    expect(
      (await call("removeMember", { user: owner, params: p })).status,
    ).toBe(409);
    expect(
      (
        await call("removeMember", {
          user: owner,
          params: { ...p, userId: owner.id },
        })
      ).status,
    ).toBe(409);
    expect(await memberRole(owner.budgetId, owner.id)).toBe("owner");

    // The partner cannot take the budget: only an owner can transfer.
    expect(
      (
        await call("transferOwnership", {
          user: partner,
          params: { budgetId: owner.budgetId, userId: partner.id },
          body: { demoteSelf: false },
        })
      ).status,
    ).toBe(403);

    const t = await call<any>("transferOwnership", {
      user: owner,
      params: { budgetId: owner.budgetId, userId: partner.id },
      body: { demoteSelf: true },
    });
    expect(t.status).toBe(200);
    const list = await members(partner, owner.budgetId);
    expect(list.filter(m => m.role === "owner").map(m => m.userId)).toEqual([
      partner.id,
    ]);
    expect(await memberRole(owner.budgetId, owner.id)).toBe("editor");
    // The former owner can now leave.
    expect(
      (
        await call("removeMember", {
          user: owner,
          params: { budgetId: owner.budgetId, userId: owner.id },
        })
      ).status,
    ).toBe(204);
  });

  it("two owners can each demote only until one remains", async () => {
    const a = await createUser("a");
    const b = await createUser("b");
    await inviteAndAccept(a, a.budgetId, b, "editor");
    await call("transferOwnership", {
      user: a,
      params: { budgetId: a.budgetId, userId: b.id },
      body: { demoteSelf: false },
    });
    expect(
      (
        await call("updateMember", {
          user: a,
          params: { budgetId: a.budgetId, userId: b.id },
          body: { role: "viewer" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("updateMember", {
          user: a,
          params: { budgetId: a.budgetId, userId: a.id },
          body: { role: "viewer" },
        })
      ).status,
    ).toBe(409);
  });

  it("concurrent demotions cannot leave a budget without an owner", async () => {
    const a = await createUser("a");
    const b = await createUser("b");
    await inviteAndAccept(a, a.budgetId, b, "editor");
    await call("transferOwnership", {
      user: a,
      params: { budgetId: a.budgetId, userId: b.id },
      body: { demoteSelf: false },
    });
    const results = await Promise.all([
      call("updateMember", {
        user: a,
        params: { budgetId: a.budgetId, userId: b.id },
        body: { role: "viewer" },
      }),
      call("updateMember", {
        user: b,
        params: { budgetId: a.budgetId, userId: a.id },
        body: { role: "viewer" },
      }),
    ]);
    // Whoever loses the race is refused: 409 (last owner) or 403 (already demoted).
    const statuses = results.map(r => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const rows = await db()
      .select()
      .from(schema.budgetMembers)
      .where(eq(schema.budgetMembers.budgetId, a.budgetId));
    expect(rows.filter(r => r.role === "owner")).toHaveLength(1);
  });
});

describe("M4-API-7 removing a member keeps their transactions", () => {
  it("deletes only the membership", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    await inviteAndAccept(owner, owner.budgetId, guest, "editor");
    const tx = await seedTransaction(guest, owner.budgetId, {
      name: "Guest spend",
    });
    const r = await call("removeMember", {
      user: owner,
      params: { budgetId: owner.budgetId, userId: guest.id },
    });
    expect(r.status).toBe(204);
    expect(await memberRole(owner.budgetId, guest.id)).toBeUndefined();
    const got = await call<any>("getTransaction", {
      user: owner,
      params: { budgetId: owner.budgetId, transactionId: tx.id },
    });
    expect(got.body.name).toBe("Guest spend");
    const [row] = await db()
      .select({ by: schema.transactions.createdBy })
      .from(schema.transactions)
      .where(eq(schema.transactions.id, tx.id));
    expect(row?.by).toBe(guest.id);
    // The removed user no longer sees the budget.
    expect(
      (
        await call("getBudget", {
          user: guest,
          params: { budgetId: owner.budgetId },
        })
      ).status,
    ).toBe(404);
  });

  it("a member can leave a budget", async () => {
    const owner = await createUser("owner");
    const guest = await createUser("guest");
    await inviteAndAccept(owner, owner.budgetId, guest, "viewer");
    expect(
      (
        await call("removeMember", {
          user: guest,
          params: { budgetId: owner.budgetId, userId: guest.id },
        })
      ).status,
    ).toBe(204);
  });
});

describe("M4-API-9 email", () => {
  it("sends the link when SMTP is configured and not otherwise; the response always has the link", async () => {
    const owner = await createUser("owner");
    const sent: any[] = [];
    const withMail = createServices(container().db.db, {
      appUrl: "https://kash.example.test",
      emailConfigured: true,
      sendInvite: async m => void sent.push(m),
    });
    const a = await withMail.invites.create(owner.actor, owner.budgetId, {
      email: "mail@example.test",
      role: "editor",
    });
    expect(a.emailSent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mail@example.test");
    expect(sent[0].url).toBe(a.inviteUrl);
    expect(a.inviteUrl).toMatch(
      /^https:\/\/kash\.example\.test\/invite\/.{20,}/,
    );

    const noMail = createServices(container().db.db, {
      emailConfigured: false,
      sendInvite: async m => void sent.push(m),
    });
    const b = await noMail.invites.create(owner.actor, owner.budgetId, {
      email: "nomail@example.test",
      role: "editor",
    });
    expect(b.emailSent).toBe(false);
    expect(b.inviteUrl).toContain("/invite/");

    const failing = createServices(container().db.db, {
      emailConfigured: true,
      sendInvite: async () => {
        throw new Error("smtp down");
      },
    });
    const c = await failing.invites.create(owner.actor, owner.budgetId, {
      email: "fail@example.test",
      role: "viewer",
    });
    expect(c.emailSent).toBe(false); // the invite still exists and the link still works
    expect(c.inviteUrl).toContain("/invite/");
  });
});

describe("M4-API-10 pending invite cap", () => {
  it("the 21st pending invite is refused", async () => {
    const owner = await createUser("owner");
    for (let i = 0; i < 20; i++)
      expect(
        (await create(owner, owner.budgetId, `cap${i}@example.test`)).status,
      ).toBe(201);
    const r = await create(owner, owner.budgetId, "cap20@example.test");
    expect(r.status).toBe(409);
    // Revoking one frees a slot.
    const list = await call<any>("listInvites", {
      user: owner,
      params: { budgetId: owner.budgetId },
    });
    await call("revokeInvite", {
      user: owner,
      params: { budgetId: owner.budgetId, inviteId: list.body.items[0].id },
    });
    expect(
      (await create(owner, owner.budgetId, "cap20@example.test")).status,
    ).toBe(201);
  });
});

describe("rate limits", () => {
  it("the public invite preview is limited per IP", async () => {
    const limiter = container().limiter;
    limiter.configure({ enabled: true });
    try {
      const headers = { "x-forwarded-for": "203.0.113.9" };
      let last = 0;
      for (let i = 0; i < 31; i++)
        last = (
          await call("previewInvite", {
            params: { token: "x".repeat(32) },
            headers,
          })
        ).status;
      expect(last).toBe(429);
      const other = await call("previewInvite", {
        params: { token: "x".repeat(32) },
        headers: { "x-forwarded-for": "203.0.113.10" },
      });
      expect(other.status).toBe(404);
    } finally {
      limiter.configure({ enabled: false });
    }
  });

  it("member endpoints are limited per user", async () => {
    const owner = await createUser("owner");
    const limiter = container().limiter;
    limiter.configure({ enabled: true });
    try {
      let last = 0;
      for (let i = 0; i < 121; i++)
        last = (
          await call("listMembers", {
            user: owner,
            params: { budgetId: owner.budgetId },
          })
        ).status;
      expect(last).toBe(429);
    } finally {
      limiter.configure({ enabled: false });
    }
  });
});

describe("M4-AZ-1..5", () => {
  let owner: TestUser,
    editor: TestUser,
    viewer: TestUser,
    outsider: TestUser,
    other: TestUser;
  beforeAll(async () => {
    [owner, editor, viewer, outsider, other] = await Promise.all([
      createUser("owner"),
      createUser("editor"),
      createUser("viewer"),
      createUser("outsider"),
      createUser("other"),
    ]);
    await inviteAndAccept(owner, owner.budgetId, editor, "editor");
    await inviteAndAccept(owner, owner.budgetId, viewer, "viewer");
  });

  it("M4-AZ-1 editors and viewers cannot list, create, revoke or resend invites", async () => {
    const inv = await create(owner, owner.budgetId, "az1@example.test");
    const p = { budgetId: owner.budgetId, inviteId: inv.body.invite.id };
    for (const user of [editor, viewer]) {
      expect(
        (
          await call("listInvites", {
            user,
            params: { budgetId: owner.budgetId },
          })
        ).status,
      ).toBe(403);
      expect(
        (await create(user, owner.budgetId, "az1b@example.test")).status,
      ).toBe(403);
      expect((await call("revokeInvite", { user, params: p })).status).toBe(
        403,
      );
      expect((await call("resendInvite", { user, params: p })).status).toBe(
        403,
      );
    }
  });

  it("M4-AZ-2 an owner cannot reach another budget's invite through their own budget's path", async () => {
    const foreign = await create(
      outsider,
      outsider.budgetId,
      "az2@example.test",
    );
    const before = await snapshot(outsider.budgetId);
    const p = { budgetId: owner.budgetId, inviteId: foreign.body.invite.id };
    expect(
      (await call("revokeInvite", { user: owner, params: p })).status,
    ).toBe(404);
    expect(
      (await call("resendInvite", { user: owner, params: p })).status,
    ).toBe(404);
    expect(await snapshot(outsider.budgetId)).toEqual(before);
  });

  it("M4-AZ-3 an editor cannot change roles or remove others, but can remove themselves", async () => {
    const p = { budgetId: owner.budgetId, userId: viewer.id };
    expect(
      (
        await call("updateMember", {
          user: editor,
          params: p,
          body: { role: "owner" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await call("removeMember", { user: editor, params: p })).status,
    ).toBe(403);
    expect(
      (
        await call("removeMember", {
          user: editor,
          params: { ...p, userId: owner.id },
        })
      ).status,
    ).toBe(403);
    expect(await memberRole(owner.budgetId, viewer.id)).toBe("viewer");
    const self = await call("removeMember", {
      user: editor,
      params: { budgetId: owner.budgetId, userId: editor.id },
    });
    expect(self.status).toBe(204);
    await inviteAndAccept(owner, owner.budgetId, editor, "editor");
  });

  it("M4-AZ-4 accepting with a different email is 403 and creates no membership", async () => {
    const inv = await create(
      owner,
      owner.budgetId,
      "someone-else@example.test",
    );
    const token = tokenOf(inv.body.inviteUrl);
    const before = await snapshot(owner.budgetId);
    const r = await call("acceptInvite", { user: other, params: { token } });
    expect(r.status).toBe(403);
    expect(await memberRole(owner.budgetId, other.id)).toBeUndefined();
    expect(await snapshot(owner.budgetId)).toEqual(before); // and the invite stays usable
    expect((await call("acceptInvite", { params: { token } })).status).toBe(
      401,
    );
  });

  it("M4-AZ-5 unknown, expired, revoked and accepted tokens preview as the identical 404", async () => {
    const mk = async (email: string) => {
      const r = await create(owner, owner.budgetId, email);
      return {
        token: tokenOf(r.body.inviteUrl),
        id: r.body.invite.id as string,
      };
    };
    const expired = await mk("az5-expired@example.test");
    await expire(expired.id);
    const revoked = await mk("az5-revoked@example.test");
    await call("revokeInvite", {
      user: owner,
      params: { budgetId: owner.budgetId, inviteId: revoked.id },
    });
    const accepted = await createUser("az5");
    const acc = await create(owner, owner.budgetId, accepted.email);
    await call("acceptInvite", {
      user: accepted,
      params: { token: tokenOf(acc.body.inviteUrl) },
    });

    const bodies = await Promise.all(
      [
        "unknown-token-unknown-token-unknown-token",
        expired.token,
        revoked.token,
        tokenOf(acc.body.inviteUrl),
      ].map(token => call<any>("previewInvite", { params: { token } })),
    );
    for (const b of bodies) expect(b.status).toBe(404);
    const first = JSON.stringify(bodies[0]?.body);
    for (const b of bodies) expect(JSON.stringify(b.body)).toBe(first);
  });
});
