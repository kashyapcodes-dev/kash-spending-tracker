/** Operator CLI. Usage: `pnpm kash rotate-keys` (reads DATABASE_URL, APP_ENCRYPTION_KEY[_PREVIOUS]). */
import { createSecretBox, loadConfig, rotateKeys } from "@kash/core";
import { createDb } from "@kash/db";

async function main() {
  const [command] = process.argv.slice(2);
  if (command !== "rotate-keys") {
    console.error("Usage: pnpm kash rotate-keys");
    process.exit(2);
  }
  const config = loadConfig(process.env);
  if (!config.APP_ENCRYPTION_KEY) {
    console.error("APP_ENCRYPTION_KEY is not set; nothing to rotate to.");
    process.exit(1);
  }
  const box = createSecretBox(
    config.APP_ENCRYPTION_KEY,
    config.APP_ENCRYPTION_KEY_PREVIOUS,
  );
  const handle = createDb(config.DATABASE_URL);
  try {
    const r = await rotateKeys(handle.db, box);
    console.log(
      `Re-encrypted ${r.rotated} secret(s); ${r.unchanged} already on the current key.`,
    );
  } finally {
    await handle.close?.();
  }
}
main().catch(e => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
