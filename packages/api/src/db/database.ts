import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { readVersion } from "../common/config/version.js";
import { toSearchText } from "../common/text/search-text.js";
import * as schema from "./schema.js";

/** Its row in `settings` says that `rewriteDatabase` has run to its end, or that the database never needed it. */
const REWRITTEN_KEY = "maintenance.rewritten_for_0_3";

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
 * The file holds migrations that this version does not know, from a newer version or a fork, so this version could
 * store something wrong in it.
 */
export class NewerDatabaseError extends Error {
  constructor(filename: string, migrations: { applied: number; known: number }) {
    super(
      `The database ${filename} was made by a newer or different version of Janua. Start the version that last used it, or one that is based on it, or restore a backup from before the upgrade; see docs/upgrading.md. The database has ${migrations.applied} migrations, and Janua ${readVersion()} knows ${migrations.known}.`,
    );
    this.name = "NewerDatabaseError";
  }
}

/**
 * Opens the database, creating the file and its directory if needed, and applies pending migrations.
 * Throws OutdatedDatabaseError for a database from before the first migration, and NewerDatabaseError, without changing
 * anything, for one that a newer or different version has migrated.
 */
export function openDatabase(filename: string, options: OpenDatabaseOptions = {}): Database {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const migrationsFolder = options.migrationsDir ?? defaultMigrationsDir();
  const client = new SqliteDatabase(filename);
  let isNew: boolean;
  try {
    isNew = !isMigrated(client);
    // First, because switching to WAL already writes into the file.
    assertNotNewer(client, filename, migrationsFolder);
  } catch (error) {
    client.close();
    throw error;
  }
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  // Overwrites most of a deleted row at once. Otherwise all of its text stays in the file, and so in every backup, until
  // something else needs the space. Some can stay all the same: see "Data" in docs/architecture.md.
  client.pragma("secure_delete = ON");
  // SQLite's own lower() and LIKE ignore case for the letters A to Z only.
  client.function("search_text", { deterministic: true }, (value) =>
    typeof value === "string" ? toSearchText(value) : value,
  );
  const db = drizzle(client, { schema });
  try {
    migrate(db, { migrationsFolder });
    // No earlier version has written into it, so it holds nothing that has to go.
    if (isNew) markRewritten(db);
  } catch (error) {
    client.close();
    throw isTableConflict(error) ? new OutdatedDatabaseError(filename) : error;
  }
  return db;
}

/**
 * Drizzle ignores migrations that it does not know, and would go on with a database of a newer version or of a fork.
 * One from before our first migration is not looked at here: such a database gets an OutdatedDatabaseError.
 */
function assertNotNewer(client: SqliteDatabase.Database, filename: string, migrationsFolder: string): void {
  if (!isMigrated(client)) return;
  const applied = client.prepare("SELECT created_at FROM __drizzle_migrations").pluck().all().map(Number);
  const known = readMigrationFiles({ migrationsFolder }).map(({ folderMillis }) => folderMillis);
  const isUnknown = (date: number) => !known.includes(date) && date > Math.min(...known);
  if (applied.length > known.length || applied.some(isUnknown)) {
    throw new NewerDatabaseError(filename, { applied: applied.length, known: known.length });
  }
}

function isMigrated(client: SqliteDatabase.Database): boolean {
  return client.prepare("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'").get() !== undefined;
}

/** A migration that creates a table which is already there. Drizzle wraps the SQLite error. */
function isTableConflict(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && /^table .+ already exists$/.test(cause.message);
}

/** False for a database of an earlier version, until `rewriteDatabase` has succeeded on it. */
export function isDatabaseRewritten(db: Database): boolean {
  return db.select().from(schema.settings).where(eq(schema.settings.key, REWRITTEN_KEY)).get() !== undefined;
}

function markRewritten(db: Database): void {
  db.insert(schema.settings).values({ key: REWRITTEN_KEY, value: "true" }).onConflictDoNothing().run();
}

/**
 * Writes the whole file anew, so that nothing which was deleted or replaced is left in it, nor in `-wal`, and notes that
 * this is done. Throws if any step fails, and then notes nothing. Needs free space of about twice the size of the file,
 * because `-wal` grows to that size too, and nothing else runs meanwhile: only for the start.
 */
export function rewriteDatabase(db: Database): void {
  const { $client: client } = db;
  let busy: number;
  try {
    client.exec("VACUUM");
    // SQLite does not promise to keep the row numbers, by which the index finds its passages.
    client.exec("INSERT INTO knowledge_passages_fts(knowledge_passages_fts) VALUES ('rebuild')");
  } finally {
    // Also after a failure, or `-wal` would keep the space that it grew to on a disk that is full.
    [{ busy }] = client.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>;
  }
  if (busy) throw Object.assign(new Error("Another program is using the database"), { code: "SQLITE_BUSY" });
  // Last, so that the next start tries again after a failure, or if the process ends before this.
  markRewritten(db);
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
