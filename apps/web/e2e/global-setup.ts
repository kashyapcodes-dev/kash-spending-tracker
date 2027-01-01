import { writeFileSync } from "node:fs";
import { Client } from "pg";
import { runMigrations } from "@kash/db/migrate";
import { E2E_DB_URL, MAIL_FILE } from "./env";

/** Fresh schema and mail file for every end-to-end run. */
export default async function globalSetup() {
  // create-db.ts made the database. The web servers are already up and pg-boss has created its own
  // schema in it, so keep the database and reset only the app's schemas.
  const db = new Client({ connectionString: E2E_DB_URL });
  await db.connect();
  await db.query(
    "drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;",
  );
  await db.end();
  await runMigrations(E2E_DB_URL);
  writeFileSync(MAIL_FILE, "");
}
