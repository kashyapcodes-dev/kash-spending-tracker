import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@kash/db";
import { createSecretBox, rotateKeys, secretAad } from "@kash/core";
import { container, createUser, db } from "./helpers";

describe("M5-U-5 rotate-keys", () => {
  it("re-encrypts every secret to the current key and keeps it decryptable", async () => {
    const u = await createUser("rot");
    const oldKey = randomBytes(32).toString("base64");
    // The suite's own key is the "current" one, so rows other tests created count as already rotated.
    const newKey = process.env.APP_ENCRYPTION_KEY!;
    const oldBox = createSecretBox(oldKey);
    const id = crypto.randomUUID();
    await db()
      .insert(schema.bankConnections)
      .values({
        id,
        budgetId: u.budgetId,
        provider: "plaid",
        institutionName: "X",
        secretEncrypted: oldBox.encryptSecret(
          "bank-token",
          secretAad(id),
          "tok-123",
        ),
        createdBy: u.id,
      });
    const box = createSecretBox(newKey, oldKey);
    const first = await rotateKeys(container().db.db, box);
    expect(first.rotated).toBeGreaterThanOrEqual(1);
    const [row] = await db()
      .select()
      .from(schema.bankConnections)
      .where(eq(schema.bankConnections.id, id));
    expect(box.isCurrent(row!.secretEncrypted)).toBe(true);
    expect(
      createSecretBox(newKey).decryptSecret(
        "bank-token",
        secretAad(id),
        row!.secretEncrypted,
      ),
    ).toBe("tok-123");
    expect((await rotateKeys(container().db.db, box)).rotated).toBe(0);
  });
});
