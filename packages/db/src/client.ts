import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Database;
  pool: Pool;
  close(): Promise<void>;
}

/** Open a connection pool and a Drizzle instance for it. */
export function createDb(connectionString: string): DbHandle {
  const pool = new Pool({ connectionString });
  // An idle client that loses its connection (database restarted) emits "error". Unhandled, that
  // crashes the process; handled, the pool discards the client and reconnects on the next query.
  pool.on("error", err =>
    console.error("[kash] database connection error:", err.message),
  );
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
