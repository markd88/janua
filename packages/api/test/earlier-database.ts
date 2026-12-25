import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { openDatabase, type Database } from "../src/db/database.js";

/**
 * A database file as an earlier version left it, whose schema ended with this many migrations: 6 in 0.2.0. Close it
 * before you open it again.
 */
export function openEarlierVersion(file: string, migrationCount: number): Database {
  const migrationsDir = mkdtempSync(join(tmpdir(), "janua-migrations-"));
  onTestFinished(() => rmSync(migrationsDir, { recursive: true, force: true }));
  cpSync(new URL("../src/db/migrations", import.meta.url), migrationsDir, { recursive: true });
  const journalFile = join(migrationsDir, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: unknown[] };
  writeFileSync(journalFile, JSON.stringify({ ...journal, entries: journal.entries.slice(0, migrationCount) }));
  const db = openDatabase(file, { migrationsDir });
  forgetRewrite(db);
  return db;
}

/** Makes the database one that this version has not written anew yet, as every earlier version left it. */
export function forgetRewrite(db: Database): void {
  db.$client.exec("DELETE FROM settings WHERE key = 'maintenance.rewritten_for_0_3'");
}
