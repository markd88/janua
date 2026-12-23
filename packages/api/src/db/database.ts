import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

export type Database = BetterSQLite3Database<typeof schema> & { $client: SqliteDatabase.Database };

export interface OpenDatabaseOptions {
  /** Defaults to the migrations that ship with the code. */
  migrationsDir?: string;
}

/** Opens the database, creating the file and its directory if needed, and applies pending migrations. */
export function openDatabase(filename: string, options: OpenDatabaseOptions = {}): Database {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const client = new SqliteDatabase(filename);
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  const db = drizzle(client, { schema });
  migrate(db, { migrationsFolder: options.migrationsDir ?? defaultMigrationsDir() });
  return db;
}

export function closeDatabase(db: Database): void {
  db.$client.close();
}

// The build does not copy the SQL files, so code running from dist/db reads them from src/db.
function defaultMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const besideSource = join(here, "migrations");
  return existsSync(besideSource) ? besideSource : join(here, "../../src/db/migrations");
}
