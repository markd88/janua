import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { SqliteStore } from "../src/db/sqlite-store.js";
import { InMemoryStore } from "../src/db/store.js";

describe("ConversationStore", () => {
  it("restores messages for the same visitor and rejects mismatched visitors", () => {
    const store = new InMemoryStore();
    store.appendMessage({
      conversationId: "conv_1",
      visitorId: "visitor_1",
      message: { role: "user", content: "hello", createdAt: new Date().toISOString() },
    });

    expect(store.loadRecentMessages({ conversationId: "conv_1", visitorId: "visitor_1", limit: 50 })).toHaveLength(1);
    expect(() => store.loadRecentMessages({ conversationId: "conv_1", visitorId: "visitor_2", limit: 50 })).toThrow(
      "Conversation visitor mismatch",
    );
  });

  it("cleans expired in-memory conversations and messages", () => {
    const store = new InMemoryStore();
    store.appendMessage({
      conversationId: "conv_expired_memory",
      visitorId: "visitor_expired_memory",
      message: { role: "user", content: "hello", createdAt: new Date().toISOString() },
    });

    const result = store.cleanupExpiredConversations(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));

    expect(result).toEqual({ conversationsDeleted: 1, messagesDeleted: 1 });
    expect(store.getConversation("conv_expired_memory")).toBeUndefined();
    expect(store.loadConversationMessages("conv_expired_memory")).toHaveLength(0);
  });

  it("persists conversations and knowledge to a SQLite file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-"));
    const filename = join(dir, "janua.db");

    try {
      const first = await SqliteStore.create({ filename });
      first.appendMessage({
        conversationId: "conv_sqlite",
        visitorId: "visitor_sqlite",
        message: { role: "user", content: "hello sqlite", createdAt: new Date().toISOString() },
      });
      first.upsertQAPair({ id: "qa_sqlite", question: "Persist?", answer: "Yes.", tags: ["db"] });

      const second = await SqliteStore.create({ filename });

      expect(
        second.loadRecentMessages({ conversationId: "conv_sqlite", visitorId: "visitor_sqlite", limit: 50 }),
      ).toHaveLength(1);
      expect(second.listQAPairs().some((pair) => pair.id === "qa_sqlite")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("applies Drizzle migrations for a fresh SQLite file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-migrate-"));
    const filename = join(dir, "janua.db");

    try {
      await SqliteStore.create({ filename });
      const db = new Database(filename, { readonly: true });
      const migrationTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
        .get();
      db.close();

      expect(migrationTable).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("upgrades untouched legacy demo defaults in SQLite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-demo-upgrade-"));
    const filename = join(dir, "janua.db");

    try {
      const first = await SqliteStore.create({ filename });
      first.setSetting("site_name", "Janua Demo");
      first.setSetting(
        "business_info",
        JSON.stringify({
          business_name: "Janua Demo Business",
          phone: "+1-555-0100",
          email: "hello@example.com",
          address: "123 Demo Street",
          store_hours: "Mon-Fri 9am-5pm",
          services: ["consultation", "quotes", "support"],
          service_area: "Local area",
          custom_fields: {},
        }),
      );
      first.upsertQAPair({
        id: "qa_demo_1",
        question: "What services do you offer?",
        answer: "We offer consultations, quotes, and customer support.",
        tags: ["services"],
      });

      const upgraded = await SqliteStore.create({ filename });

      expect(upgraded.getSetting("site_name")).toBe("Janua Spa");
      expect(upgraded.getBusinessInfo().business_name).toBe("Janua Spa");
      expect(upgraded.listQAPairs().find((pair) => pair.id === "qa_demo_1")?.answer).toContain("Janua Spa");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps customized business info when upgrading SQLite defaults", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-custom-info-"));
    const filename = join(dir, "janua.db");

    try {
      const first = await SqliteStore.create({ filename });
      first.setSetting("site_name", "Custom Wellness");
      first.setBusinessInfo({
        business_name: "Custom Wellness",
        phone: "+1-555-0199",
        email: "hello@custom.example",
        address: "99 Custom Street",
        store_hours: "Daily 9am-6pm",
        services: "Custom Wellness offers massage services.",
        custom_fields: {},
      });

      const upgraded = await SqliteStore.create({ filename });

      expect(upgraded.getSetting("site_name")).toBe("Custom Wellness");
      expect(upgraded.getBusinessInfo().business_name).toBe("Custom Wellness");
      expect(upgraded.getBusinessInfo().phone).toBe("+1-555-0199");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("updates and returns a single SQLite lead status", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-lead-status-"));
    const filename = join(dir, "janua.db");

    try {
      const store = await SqliteStore.create({ filename });
      store.upsertLead({
        id: "lead_sqlite_status",
        conversationId: "conv_sqlite_status",
        name: "Ada",
        email: "ada-status@example.com",
        message: "Please call me",
        source: "janua-widget",
        status: "new",
        notificationStatus: "not_configured",
        createdAt: new Date().toISOString(),
      });

      const updated = store.updateLeadStatus("lead_sqlite_status", "contacted");

      expect(updated?.status).toBe("contacted");
      expect(updated?.email).toBe("ada-status@example.com");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("cleans expired SQLite conversations and messages", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-sqlite-cleanup-"));
    const filename = join(dir, "janua.db");

    try {
      const store = await SqliteStore.create({ filename });
      store.appendMessage({
        conversationId: "conv_expired_sqlite",
        visitorId: "visitor_expired_sqlite",
        message: { role: "user", content: "hello sqlite", createdAt: new Date().toISOString() },
      });

      const result = store.cleanupExpiredConversations(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));

      expect(result).toEqual({ conversationsDeleted: 1, messagesDeleted: 1 });
      expect(store.getConversation("conv_expired_sqlite")).toBeUndefined();
      expect(store.loadConversationMessages("conv_expired_sqlite")).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
