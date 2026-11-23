import { writeFileSync } from "node:fs";
import { Client } from "pg";
import { runMigrations } from "@kash/db/migrate";
import { E2E_DB_URL, MAIL_FILE } from "./env";

/** Fresh database and mail file for every end-to-end run. */
export default async function globalSetup() {
  const admin = new Client({
    connectionString:
      process.env.E2E_ADMIN_DATABASE_URL ??
      "postgres://kash:kash@localhost:54329/postgres",
  });
  await admin.connect();
  // The web servers start before this runs and pg-boss has already created its own schema in
  // the database, so keep the database and reset only the app's schemas.
  const exists = await admin.query(
    "select 1 from pg_database where datname = 'kash_e2e'",
  );
  if (exists.rowCount === 0) await admin.query("create database kash_e2e");
  await admin.end();
  const db = new Client({ connectionString: E2E_DB_URL });
  await db.connect();
  await db.query(
    "drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;",
  );
  await db.end();
  await runMigrations(E2E_DB_URL);
  writeFileSync(MAIL_FILE, "");
}
