import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema>;

const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../../drizzle");

/** Open (and migrate) the database. Pass ":memory:" for tests. */
export function openDb(file: string): { db: Db; close: () => void } {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  // Safe with WAL (no corruption on power loss, at worst the last commit is lost) and much faster
  // for the many small writes: progress sync, sessions, jobs.
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  optimizeDb(db, true);
  return {
    db,
    close: () => {
      optimizeDb(db);
      sqlite.close();
    },
  };
}

/**
 * Refresh SQLite's query-planner statistics. Without them the planner walks the whole books table
 * by rating for shelf queries (series, tags, collections, continue reading) instead of starting
 * from the few books on the shelf: about 30x slower at 20,000 books. Cheap when nothing changed.
 * Run at startup, after each library scan, and every few hours (see index.ts).
 */
export function optimizeDb(db: Db, atStartup = false): void {
  try {
    // analysis_limit keeps ANALYZE quick on very large tables; 0x10002 also checks every table
    // once at startup, as the SQLite docs recommend for long-lived connections.
    db.all(sql.raw("pragma analysis_limit = 1000"));
    db.all(sql.raw(atStartup ? "pragma optimize = 0x10002" : "pragma optimize"));
  } catch {
    /* statistics are an optimisation only */
  }
}

export function dbPath(configDir: string): string {
  return join(configDir, "bookbandit.sqlite");
}
