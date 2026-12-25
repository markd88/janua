import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import SqliteDatabase from "better-sqlite3";
import { sql } from "drizzle-orm";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { createConversationDao } from "../src/conversation/conversation-dao.js";
import {
  closeDatabase,
  isDatabaseRewritten,
  NewerDatabaseError,
  openDatabase,
  OutdatedDatabaseError,
  rewriteDatabase,
  type Database,
} from "../src/db/database.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { openEarlierVersion } from "./earlier-database.js";

describe("openDatabase", () => {
  it("opens a database in a directory that does not exist yet", () => {
    const file = join(temporaryDirectory(), "nested", "data", "janua.db");
    const db = open(file);

    expect(existsSync(file)).toBe(true);
    expect(createSettingsDao(db).get("missing")).toBeUndefined();
  });

  it("reopening an existing database keeps its data", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const first = openDatabase(file);
    createSettingsDao(first).set("site_token", "kept-token");
    closeDatabase(first);

    expect(createSettingsDao(open(file)).get("site_token")).toBe("kept-token");
  });

  it("persists conversations and knowledge to a SQLite file", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const createdAt = new Date().toISOString();
    const first = openDatabase(file);
    const conversations = createConversationDao(first);
    conversations.ensure({
      id: "conv_sqlite",
      visitorId: "visitor_sqlite",
      createdAt,
      updatedAt: createdAt,
      expiresAt: createdAt,
    });
    conversations.appendMessage({
      conversationId: "conv_sqlite",
      message: { role: "user", content: "hello sqlite", createdAt },
    });
    createKnowledgeDao(first).create({ id: "qa_sqlite", question: "Persist?", answer: "Yes.", tags: ["db"] });
    closeDatabase(first);

    const second = open(file);

    expect(createConversationDao(second).loadRecent({ conversationId: "conv_sqlite", limit: 50 })).toHaveLength(1);
    expect(
      createKnowledgeDao(second)
        .list()
        .some((pair) => pair.id === "qa_sqlite"),
    ).toBe(true);
  });

  it("applies Drizzle migrations for a fresh SQLite file", () => {
    const db = open(join(temporaryDirectory(), "janua.db"));

    expect(
      db.get(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`),
    ).toBeTruthy();
  });

  it("keeps the full-text index of the passages in step with them", () => {
    const db = open(join(temporaryDirectory(), "janua.db"));
    const search = (word: string) =>
      db.all<{ heading: string }>(
        sql`SELECT heading FROM knowledge_passages_fts WHERE knowledge_passages_fts MATCH ${word}`,
      );
    db.run(sql`INSERT INTO knowledge_sources (id, type, name, status, warnings, pages_found, pages_read, created_at, updated_at)
      VALUES ('src_1', 'text', 'Prices', 'ready', '[]', 0, 0, '', '')`);
    db.run(sql`INSERT INTO knowledge_passages (id, source_id, generation, page_title, heading, content)
      VALUES ('p_1', 'src_1', 1, 'Prices', 'Massage', 'A séance costs $80.')`);

    expect(search("seance")).toEqual([{ heading: "Massage" }]);

    db.run(sql`UPDATE knowledge_passages SET content = 'A facial costs $60.' WHERE id = 'p_1'`);
    expect(search("seance")).toEqual([]);
    expect(search("facial")).toHaveLength(1);

    // Deleting a source deletes its passages, and they leave the index too.
    db.run(sql`DELETE FROM knowledge_sources WHERE id = 'src_1'`);
    expect(search("facial")).toEqual([]);
  });

  it("explains what to do with a database from an earlier version, and closes it", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const old = new SqliteDatabase(file);
    old.exec("CREATE TABLE conversations (id text PRIMARY KEY NOT NULL)");
    old.close();

    expect(() => openDatabase(file)).toThrow(OutdatedDatabaseError);
    expect(() => openDatabase(file)).toThrow(/^[^\n]*janua\.db[^\n]*earlier version[^\n]*CHANGELOG\.md[^\n]*$/);
    // SQLite removes this file when the last connection closes.
    expect(existsSync(`${file}-wal`)).toBe(false);
  });

  it("refuses a database from a newer version, and leaves it as it is", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const newer = openDatabase(file);
    createSettingsDao(newer).set("site_token", "kept-token");
    newer.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-the-future', 9999999999999)`);
    closeDatabase(newer);

    expect(() => openDatabase(file)).toThrow(NewerDatabaseError);
    expect(() => openDatabase(file)).toThrow(/newer or different version of Janua.*docs\/upgrading\.md/);

    const raw = new SqliteDatabase(file, { readonly: true });
    onTestFinished(() => void raw.close());
    expect(raw.prepare("SELECT value FROM settings WHERE key = 'site_token'").pluck().get()).toBe("kept-token");
    expect(raw.prepare("SELECT max(created_at) FROM __drizzle_migrations").pluck().get()).toBe(9999999999999);
  });

  it("refuses a database of a fork, with a migration of its own that is dated before our last one", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const fork = openDatabase(file);
    fork.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-a-fork', 1798100000000)`);
    closeDatabase(fork);

    expect(() => openDatabase(file)).toThrow(NewerDatabaseError);
    expect(() => openDatabase(file)).toThrow(/newer or different version of Janua/);
  });

  it("refuses a database of a fork that lacks our last migration, before it adds that one", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const fork = openDatabase(file);
    fork.run(sql`
      UPDATE __drizzle_migrations SET hash = 'from-a-fork', created_at = 1798100000000
      WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)`);
    fork.run(sql`DROP TABLE daily_counts`);
    closeDatabase(fork);

    expect(() => openDatabase(file)).toThrow(NewerDatabaseError);

    const raw = new SqliteDatabase(file, { readonly: true });
    onTestFinished(() => void raw.close());
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'daily_counts'").get()).toBeUndefined();
  });

  it("does not change a byte of a newer database, also of a restored backup, and says what it has and knows", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const newer = openDatabase(file);
    newer.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-the-future', 9999999999999)`);
    const applied = newer.$client.prepare("SELECT count(*) FROM __drizzle_migrations").pluck().get() as number;
    // As in a backup. Opening it as usual would switch it to WAL, which is written into the file.
    newer.$client.pragma("journal_mode = DELETE");
    closeDatabase(newer);
    const before = readFileSync(file);

    expect(() => openDatabase(file)).toThrow(`has ${applied} migrations, and Janua ${packageJson.version} knows`);
    expect(() => openDatabase(file)).toThrow(`knows ${applied - 1}.`);

    expect(readFileSync(file).equals(before)).toBe(true);
    expect(existsSync(`${file}-wal`)).toBe(false);
  });

  it("reports any other migration failure as it is, and closes the database", () => {
    const directory = temporaryDirectory();
    const file = join(directory, "janua.db");
    const migrationsDir = join(directory, "migrations");
    mkdirSync(join(migrationsDir, "meta"), { recursive: true });
    writeFileSync(join(migrationsDir, "meta/_journal.json"), '{"entries":[{"tag":"0000_bad","when":1}]}');
    writeFileSync(join(migrationsDir, "0000_bad.sql"), "CREATE TABLE broken");

    expect(() => openDatabase(file, { migrationsDir })).toThrow(/CREATE TABLE broken/);
    expect(existsSync(`${file}-wal`)).toBe(false);
  });

  it("turns the deliveries of an earlier version into jobs, in their order", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const earlier = openEarlierVersion(file, 3);
    earlier.$client.exec(`
      INSERT INTO leads (id, name, message, source, status, notification_status, created_at) VALUES
        ('lead_b', 'Ben', 'Hi', 'janua-widget', 'new', 'pending', '2026-01-01T00:00:00.000Z'),
        ('lead_a', 'Ada', 'Hi', 'janua-widget', 'new', 'pending', '2026-01-01T00:00:01.000Z');
      INSERT INTO lead_deliveries (id, lead_id, attempts, next_attempt_at, created_at) VALUES
        ('1', 'lead_b', 2, '2026-01-01T00:05:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('2', 'lead_a', 0, '2026-01-01T00:05:00.000Z', '2026-01-01T00:00:01.000Z');
    `);
    closeDatabase(earlier);

    const db = open(file);

    expect(db.$client.prepare("SELECT * FROM jobs ORDER BY rowid").all()).toEqual([
      {
        kind: "lead_delivery",
        key: "lead_b",
        attempts: 2,
        run_at: "2026-01-01T00:05:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        kind: "lead_delivery",
        key: "lead_a",
        attempts: 0,
        run_at: "2026-01-01T00:05:00.000Z",
        created_at: "2026-01-01T00:00:01.000Z",
      },
    ]);
    expect(db.$client.prepare("SELECT name FROM sqlite_master WHERE name = 'lead_deliveries'").all()).toEqual([]);
  });

  it.each([6, 8])("keeps a failed lead of a version with %i migrations, without attempts", (migrationCount) => {
    const file = join(temporaryDirectory(), "janua.db");
    const earlier = openEarlierVersion(file, migrationCount);
    earlier.$client.exec(`
      INSERT INTO leads (id, name, message, source, status, notification_status, last_notify_error, created_at) VALUES
        ('lead_a', 'Ada', 'Hi', 'janua-widget', 'new', 'failed', 'Webhook delivery failed: HTTP 404', '2026-01-01T00:00:00.000Z')
    `);
    closeDatabase(earlier);

    expect(open(file).$client.prepare("SELECT * FROM leads").all()).toMatchObject([
      {
        id: "lead_a",
        notification_status: "failed",
        last_notify_error: "Webhook delivery failed: HTTP 404",
        notify_attempts: null,
        last_notify_at: null,
      },
    ]);
  });

  it("keeps the questions from before it was stored whether they were turned away", () => {
    const file = join(temporaryDirectory(), "janua.db");
    const earlier = openEarlierVersion(file, 9);
    earlier.$client.exec("INSERT INTO unanswered_questions VALUES ('2026-01-01', 'a', 'Do you ship?', 2)");
    closeDatabase(earlier);

    expect(open(file).$client.prepare("SELECT * FROM unanswered_questions").all()).toEqual([
      { day: "2026-01-01", id: "a", question: "Do you ship?", count: 2, turned_away: 0 },
    ]);
  });

  // One simple case, and no guarantee: after many changes, some deleted text can still be found. See "Data" in
  // docs/architecture.md.
  it("overwrites the text of a few rows that are deleted, in the file and in a backup", async () => {
    const directory = temporaryDirectory();
    const file = join(directory, "janua.db");
    const db = open(file);
    const marker = "MARKER-5550101234";
    // One that shares its page with others, and one that needs pages of its own.
    const texts = [marker, `${marker} `.repeat(1_000)];
    const insertLead = db.$client.prepare(
      `INSERT INTO leads (id, name, message, source, status, notification_status, created_at)
       VALUES (?, 'Ada', ?, 'janua-widget', 'new', 'sent', '')`,
    );
    const insertQuestion = db.$client.prepare("INSERT INTO unanswered_questions VALUES ('2026-01-01', ?, ?, 1, 0)");
    const insertMessage = db.$client.prepare(
      "INSERT INTO messages (id, conversation_id, role, content, sources, created_at) VALUES (?, ?, 'user', ?, '[]', '')",
    );
    for (const kept of ["kept_1", "deleted", "kept_2"]) {
      db.$client.prepare("INSERT INTO conversations VALUES (?, 'visitor', '', '', '')").run(kept);
      texts.forEach((text, index) => {
        const content = kept === "deleted" ? text : `Kept text ${index}`;
        for (const insert of [insertLead, insertQuestion]) insert.run(`${kept}_${index}`, content);
        insertMessage.run(`${kept}_${index}`, kept, content);
      });
    }
    db.$client.pragma("wal_checkpoint(TRUNCATE)");
    expect(readFileSync(file).includes(marker)).toBe(true);

    db.$client.exec(`
      DELETE FROM leads WHERE id LIKE 'deleted%';
      DELETE FROM unanswered_questions WHERE id LIKE 'deleted%';
      DELETE FROM conversations WHERE id = 'deleted';
    `);
    const backup = join(directory, "backup.db");
    await db.$client.backup(backup);
    db.$client.pragma("wal_checkpoint(TRUNCATE)");

    for (const path of [file, backup]) {
      expect(readFileSync(path).includes("Kept text 0")).toBe(true);
      expect(readFileSync(path).includes(marker)).toBe(false);
    }
  });

  it("gives the space of the log back when the file cannot be written anew", () => {
    const file = join(temporaryDirectory(), "janua.db");
    closeDatabase(openEarlierVersion(file, 6));
    const db = open(file);
    createSettingsDao(db).set("filler", "x".repeat(100_000));
    expect(statSync(`${file}-wal`).size).toBeGreaterThan(100_000);
    vi.spyOn(db.$client, "exec").mockImplementation(() => {
      throw new Error("database or disk is full");
    });

    expect(() => rewriteDatabase(db)).toThrow("database or disk is full");

    expect(statSync(`${file}-wal`).size).toBe(0);
    expect(isDatabaseRewritten(db)).toBe(false);
  });

  it("enforces foreign keys", () => {
    const db = openDatabase(":memory:");

    expect(() =>
      createConversationDao(db).appendMessage({
        conversationId: "missing",
        message: { role: "user", content: "hello", createdAt: new Date().toISOString() },
      }),
    ).toThrow();
  });
});

describe("stored JSON", () => {
  it("reports a corrupt row as an internal error, not as a validation error", () => {
    const db = openDatabase(":memory:");
    createSettingsDao(db).set("business_info", JSON.stringify({ businessName: 42 }));

    expect(() => createBusinessInfoDao(db).get()).toThrow("Stored business_info is invalid");
  });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "janua-db-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Opens a database file that is closed when the test ends, before its directory is removed. */
function open(file: string): Database {
  const db = openDatabase(file);
  onTestFinished(() => closeDatabase(db));
  return db;
}
