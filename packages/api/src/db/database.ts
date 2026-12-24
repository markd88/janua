import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { toSearchText } from "../common/text/search-text.js";
import * as schema from "./schema.js";

export type Database = BetterSQLite3Database<typeof schema> & { $client: SqliteDatabase.Database };

export interface OpenDatabaseOptions {
  /** Defaults to the migrations that ship with the code. */
  migrationsDir?: string;
}

/** The file holds the tables of a version that the migrations do not start from. */
export class OutdatedDatabaseError extends Error {
  constructor(filename: string) {
    super(
      `The database ${filename} was created by an earlier version of Janua and cannot be upgraded. Move the file away to start with a new database; see CHANGELOG.md.`,
    );
    this.name = "OutdatedDatabaseError";
  }
}

/**
 * Opens the database, creating the file and its directory if needed, and applies pending migrations.
 * Throws OutdatedDatabaseError for a database from before the first migration.
 */
export function openDatabase(filename: string, options: OpenDatabaseOptions = {}): Database {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const client = new SqliteDatabase(filename);
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  // SQLite's own lower() and LIKE ignore case for the letters A to Z only.
  client.function("search_text", { deterministic: true }, (value) =>
    typeof value === "string" ? toSearchText(value) : value,
  );
  const db = drizzle(client, { schema });
  try {
    migrate(db, { migrationsFolder: options.migrationsDir ?? defaultMigrationsDir() });
  } catch (error) {
    client.close();
    throw isTableConflict(error) ? new OutdatedDatabaseError(filename) : error;
  }
  return db;
}

/** A migration that creates a table which is already there. Drizzle wraps the SQLite error. */
function isTableConflict(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && /^table .+ already exists$/.test(cause.message);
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
