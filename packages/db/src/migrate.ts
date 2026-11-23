import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { createDb } from "./client";

export const migrationsFolder = fileURLToPath(
  new URL("../drizzle", import.meta.url),
);

/** Arbitrary constant: serialises migrations across app instances starting at the same time. */
const MIGRATION_LOCK_ID = 727_274_001;

/**
 * Apply all committed migrations. Idempotent, and safe when several instances start together:
 * a Postgres advisory lock makes the others wait, then find nothing left to do.
 */
export async function runMigrations(
  connectionString: string,
  folder: string = migrationsFolder,
): Promise<void> {
  const lock = new Client({ connectionString });
  await lock.connect();
  const handle = createDb(connectionString);
  try {
    await lock.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await migrate(handle.db, { migrationsFolder: folder });
  } finally {
    await lock
      .query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
      .catch(() => undefined);
    await lock.end();
    await handle.close();
  }
}
