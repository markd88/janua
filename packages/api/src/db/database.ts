import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { readVersion } from "../common/config/version.js";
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

/** The file holds migrations that this version does not know, so this version could store something wrong in it. */
export class NewerDatabaseError extends Error {
  constructor(filename: string, migrations: { applied: number; known: number }) {
    super(
      `The database ${filename} was last used by a newer version of Janua. Start that version or a newer one, or restore a backup from before the upgrade; see docs/upgrading.md. The database has ${migrations.applied} migrations, and Janua ${readVersion()} knows ${migrations.known}.`,
    );
    this.name = "NewerDatabaseError";
  }
}

/**
 * Opens the database, creating the file and its directory if needed, and applies pending migrations.
 * Throws OutdatedDatabaseError for a database from before the first migration, and NewerDatabaseError, without changing
 * anything, for one that a newer version has migrated.
 */
export function openDatabase(filename: string, options: OpenDatabaseOptions = {}): Database {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const migrationsFolder = options.migrationsDir ?? defaultMigrationsDir();
  const client = new SqliteDatabase(filename);
  try {
    // First, because switching to WAL already writes into the file.
    assertNotNewer(client, filename, migrationsFolder);
  } catch (error) {
    client.close();
    throw error;
  }
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  // SQLite's own lower() and LIKE ignore case for the letters A to Z only.
  client.function("search_text", { deterministic: true }, (value) =>
    typeof value === "string" ? toSearchText(value) : value,
  );
  const db = drizzle(client, { schema });
  try {
    migrate(db, { migrationsFolder });
  } catch (error) {
    client.close();
    throw isTableConflict(error) ? new OutdatedDatabaseError(filename) : error;
  }
  return db;
}

/** Drizzle ignores migrations that it does not know, and would go on with a database of a newer version. */
function assertNotNewer(client: SqliteDatabase.Database, filename: string, migrationsFolder: string): void {
  const isMigrated = client.prepare("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'").get();
  if (!isMigrated) return;
  const { applied, latest } = client
    .prepare("SELECT count(*) AS applied, max(created_at) AS latest FROM __drizzle_migrations")
    .get() as { applied: number; latest: number | null };
  const known = readMigrationFiles({ migrationsFolder });
  const latestKnown = Math.max(0, ...known.map(({ folderMillis }) => folderMillis));
  if (Number(latest) > latestKnown) throw new NewerDatabaseError(filename, { applied, known: known.length });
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
