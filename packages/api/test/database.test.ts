import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it, onTestFinished } from "vitest";
import { createConversationDao } from "../src/conversation/conversation-dao.js";
import { closeDatabase, openDatabase, type Database } from "../src/db/database.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { createSettingsDao } from "../src/site/settings-dao.js";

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
    createKnowledgeDao(first).upsert({ id: "qa_sqlite", question: "Persist?", answer: "Yes.", tags: ["db"] });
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
    createSettingsDao(db).set("business_info", JSON.stringify({ business_name: 42 }));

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
