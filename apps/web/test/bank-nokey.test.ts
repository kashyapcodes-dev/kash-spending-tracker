/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed JSON in tests */
// Separate file: this instance has no APP_ENCRYPTION_KEY and the Plaid webhook switched on.
delete process.env.APP_ENCRYPTION_KEY;
process.env.PLAID_WEBHOOKS = "true";
process.env.PLAID_CLIENT_ID = "cid";
process.env.PLAID_SECRET = "sec";

import { beforeAll, describe, expect, it } from "vitest";
import { call, createUser, type TestUser } from "./helpers";

let owner: TestUser;
beforeAll(async () => {
  owner = await createUser("nokey");
});

describe("M5-API-6 without APP_ENCRYPTION_KEY", () => {
  it("bank endpoints answer 503 encryption_not_configured; CSV import still works", async () => {
    const p = { user: owner, params: { budgetId: owner.budgetId } };
    for (const r of [
      await call<any>("startBankLink", { ...p, body: { provider: "plaid" } }),
      await call<any>("completeBankLink", {
        ...p,
        body: { provider: "plaid", publicToken: "x" },
      }),
    ]) {
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe("encryption_not_configured");
    }
    const info = await call<any>("bankProviders", { user: owner });
    expect(info.body.encryptionConfigured).toBe(false);
    const fd = new FormData();
    fd.set(
      "file",
      new File(["Date,Description,Amount\n2026-11-01,Cafe,-4.50\n"], "a.csv", {
        type: "text/csv",
      }),
    );
    const a = await call<any>("analyzeCsv", { ...p, formData: fd });
    expect(a.status).toBe(200);
  });
});

describe("M5-AZ-7 Plaid webhook", () => {
  it("rejects a missing or bad signature with 401", async () => {
    expect(
      (await call("plaidWebhook", { body: { webhook_type: "TRANSACTIONS" } }))
        .status,
    ).toBe(401);
    const bad = await call("plaidWebhook", {
      body: { webhook_type: "TRANSACTIONS" },
      headers: { "plaid-verification": "not.a.jwt" },
    });
    expect(bad.status).toBe(401);
  });
});
