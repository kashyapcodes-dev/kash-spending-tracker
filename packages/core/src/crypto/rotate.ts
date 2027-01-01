import { eq } from "drizzle-orm";
import { schema, type Database } from "@kash/db";
import type { SecretBox } from "./index";
import { secretAad } from "../services/connections";

/**
 * Re-encrypts every stored secret to the current key (`pnpm kash rotate-keys`).
 * Values already on the current key are left alone, so it is safe to run twice.
 * A value that cannot be decrypted aborts the run before anything is written.
 */
export async function rotateKeys(
  db: Database,
  box: SecretBox,
): Promise<{ rotated: number; unchanged: number }> {
  const rows = await db
    .select({
      id: schema.bankConnections.id,
      v: schema.bankConnections.secretEncrypted,
    })
    .from(schema.bankConnections);
  const next: { id: string; v: string }[] = [];
  let unchanged = 0;
  for (const r of rows) {
    if (box.isCurrent(r.v)) {
      unchanged++;
      continue;
    }
    const plain = box.decryptSecret("bank-token", secretAad(r.id), r.v);
    next.push({
      id: r.id,
      v: box.encryptSecret("bank-token", secretAad(r.id), plain),
    });
  }
  await db.transaction(async tx => {
    for (const n of next)
      await tx
        .update(schema.bankConnections)
        .set({ secretEncrypted: n.v })
        .where(eq(schema.bankConnections.id, n.id));
  });
  return { rotated: next.length, unchanged };
}
