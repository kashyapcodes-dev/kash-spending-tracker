import { eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, createServices, isSignupAllowed } from "@kash/core";
import { createDb, schema, type DbHandle } from "@kash/db";
import { runMigrations } from "@kash/db/migrate";

const ADMIN =
  process.env.TEST_ADMIN_DATABASE_URL ??
  "postgres://kash:kash@localhost:54329/postgres";
const URL = ADMIN.replace(/\/[^/]*$/, "/kash_signup_test");
let h: DbHandle;

beforeAll(async () => {
  const admin = new Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query("drop database if exists kash_signup_test with (force)");
  await admin.query("create database kash_signup_test");
  await admin.end();
  await runMigrations(URL);
  h = createDb(URL);
});
afterAll(async () => h.close());

describe("M2-U-2 SIGNUP_MODE=closed", () => {
  const make = () =>
    createAuth({
      db: h.db,
      secret: "signup-mode-secret-signup-mode-secret-1",
      baseURL: "http://localhost:3000",
      sendResetPassword: () => undefined,
      signupMode: "closed",
      disableRateLimit: true,
    });

  it("allows the first account, then rejects further signups with 403", async () => {
    const auth = make();
    expect(await isSignupAllowed(h.db, "closed")).toBe(true);
    await auth.api.signUpEmail({
      body: {
        name: "First",
        email: "first@example.test",
        password: "correct horse battery",
      },
    });
    expect(await isSignupAllowed(h.db, "closed")).toBe(false);
    await expect(
      auth.api.signUpEmail({
        body: {
          name: "Second",
          email: "second@example.test",
          password: "correct horse battery",
        },
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    // Existing users can still sign in.
    const r = await auth.api.signInEmail({
      body: { email: "first@example.test", password: "correct horse battery" },
    });
    expect(r.user.email).toBe("first@example.test");
  });

  it("open mode always allows signups", async () => {
    expect(await isSignupAllowed(h.db, "open")).toBe(true);
  });
});

describe("M4-API-8 invites and SIGNUP_MODE=closed", () => {
  it("a usable invite lets its address sign up; everyone else is still refused", async () => {
    const auth = createAuth({
      db: h.db,
      secret: "signup-mode-secret-signup-mode-secret-1",
      baseURL: "http://localhost:3000",
      sendResetPassword: () => undefined,
      signupMode: "closed",
      disableRateLimit: true,
    });
    const services = createServices(h.db);
    const [first] = await h.db.select().from(schema.user).limit(1);
    if (!first)
      throw new Error("expected the first user from the previous test");
    const owner = { userId: first.id };
    const [budget] = await services.budgets.list(owner);
    if (!budget) throw new Error("no budget");

    const created = await services.invites.create(owner, budget.id, {
      email: "invited@example.test",
      role: "viewer",
    });
    const signUp = (email: string) =>
      auth.api.signUpEmail({
        body: { name: "Guest", email, password: "correct horse battery" },
      });
    await expect(signUp("uninvited@example.test")).rejects.toMatchObject({
      statusCode: 403,
    });

    // A revoked invite stops working.
    await services.invites.revoke(owner, budget.id, created.invite.id);
    await expect(signUp("invited@example.test")).rejects.toMatchObject({
      statusCode: 403,
    });

    const again = await services.invites.create(owner, budget.id, {
      email: "Invited@Example.test",
      role: "viewer",
    });
    const r = await signUp("invited@example.test");
    expect(r.user.email).toBe("invited@example.test");
    const token = again.inviteUrl.split("/").pop() ?? "";
    await services.invites.accept({ userId: r.user.id }, token);
    expect(
      (await services.members.list(owner, budget.id)).map(m => m.email),
    ).toContain("invited@example.test");
  });
});

describe("M1-API-1 signup never leaves an account without a budget", () => {
  it("removes the user again when the default budget cannot be created", async () => {
    // Same database, but opening a transaction (how the budget is inserted) fails.
    const failing = new Proxy(h.db, {
      get: (target, prop) =>
        prop === "transaction"
          ? () => Promise.reject(new Error("budget insert failed"))
          : Reflect.get(target, prop, target),
    });
    const auth = createAuth({
      db: failing,
      secret: "signup-mode-secret-signup-mode-secret-1",
      baseURL: "http://localhost:3000",
      sendResetPassword: () => undefined,
      signupMode: "open",
      disableRateLimit: true,
    });
    await expect(
      auth.api.signUpEmail({
        body: {
          name: "Orphan",
          email: "orphan@example.test",
          password: "correct horse battery",
        },
      }),
    ).rejects.toBeDefined();
    const rows = await h.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "orphan@example.test"));
    expect(rows).toHaveLength(0);
  });
});
