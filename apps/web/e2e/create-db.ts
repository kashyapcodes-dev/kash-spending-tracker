import { Client } from "pg";

/**
 * Creates the end-to-end database if it is missing. It runs before the first web server, not in
 * global setup: Playwright starts the servers first, and the inline worker needs the database
 * to boot.
 */
async function createDatabase() {
  const admin = new Client({
    connectionString:
      process.env.E2E_ADMIN_DATABASE_URL ??
      "postgres://kash:kash@localhost:54329/postgres",
  });
  await admin.connect();
  const exists = await admin.query(
    "select 1 from pg_database where datname = 'kash_e2e'",
  );
  if (exists.rowCount === 0) await admin.query("create database kash_e2e");
  await admin.end();
}

void createDatabase();
