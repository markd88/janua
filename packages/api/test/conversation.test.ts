import { describe, expect, it } from "vitest";
import { createConversationDao } from "../src/conversation/conversation-dao.js";
import { openDatabase } from "../src/db/database.js";
import { adminHeaders, createTestApp } from "./test-app.js";

describe("Conversation API", () => {
  it("rejects restore for a mismatched visitor", async () => {
    const { app } = createTestApp();
    await app.request("/api/conversation/restore", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_api_2",
        visitorId: "visitor_api_1",
        siteToken: "dev-site-token",
      }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await app.request("/api/conversation/restore", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_api_2",
        visitorId: "visitor_api_2",
        siteToken: "dev-site-token",
      }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(401);
  });

  it("reports a visitor mismatch as SITE_TOKEN_INVALID", async () => {
    const { app } = createTestApp();
    const restore = (visitorId: string) =>
      app.request("/api/conversation/restore", {
        method: "POST",
        body: JSON.stringify({ conversationId: "conv_mismatch", visitorId, siteToken: "dev-site-token" }),
        headers: { "Content-Type": "application/json" },
      });
    await restore("visitor_owner");

    const response = await restore("visitor_other");
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.code).toBe("SITE_TOKEN_INVALID");
  });

  it("returns conversation transcript for admin", async () => {
    const { app } = createTestApp();
    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_transcript",
        visitorId: "visitor_transcript",
        siteToken: "dev-site-token",
        message: "What services do you offer?",
      }),
      headers: { "Content-Type": "application/json" },
    });
    await chat.text();

    const response = await app.request("/api/admin/conversations/conv_transcript/messages", {
      headers: adminHeaders(),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.items.map((message: { role: string }) => message.role)).toEqual(["user", "assistant"]);
    expect(body.pagination).toEqual({ page: 1, limit: 20, total: 2 });

    const secondPage = await app.request("/api/admin/conversations/conv_transcript/messages?page=2&limit=1", {
      headers: adminHeaders(),
    });
    expect((await secondPage.json()).items).toMatchObject([{ role: "assistant" }]);
  });
});

describe("ConversationService", () => {
  it("restores messages for the same visitor and rejects mismatched visitors", () => {
    const { conversationService } = createTestApp().services;
    conversationService.appendMessage({
      conversationId: "conv_1",
      visitorId: "visitor_1",
      message: { role: "user", content: "hello", createdAt: new Date().toISOString() },
    });

    expect(
      conversationService.loadRecent({ conversationId: "conv_1", visitorId: "visitor_1", limit: 50 }),
    ).toHaveLength(1);
    expect(() =>
      conversationService.loadRecent({ conversationId: "conv_1", visitorId: "visitor_2", limit: 50 }),
    ).toThrow("Conversation visitor mismatch");
  });

  it("cleans expired conversations and messages 30 days after the last activity", () => {
    const { db, services } = createTestApp();
    const { conversationService } = services;
    conversationService.appendMessage({
      conversationId: "conv_expired_memory",
      visitorId: "visitor_expired_memory",
      message: { role: "user", content: "hello", createdAt: new Date().toISOString() },
    });

    expect(conversationService.cleanupExpired(daysFromNow(29))).toEqual({
      conversationsDeleted: 0,
      messagesDeleted: 0,
    });
    const result = conversationService.cleanupExpired(daysFromNow(31));

    expect(result).toEqual({ conversationsDeleted: 1, messagesDeleted: 1 });
    expect(createConversationDao(db).get("conv_expired_memory")).toBeUndefined();
    expect(conversationService.loadAll("conv_expired_memory")).toHaveLength(0);
  });

  it("restore rejects a bad site token without opening the conversation", () => {
    const { db, services } = createTestApp();

    expect(() =>
      services.conversationService.restore({ siteToken: "wrong", conversationId: "conv_1", visitorId: "visitor_1" }),
    ).toThrow("Invalid site token");
    expect(createConversationDao(db).get("conv_1")).toBeUndefined();
  });
});

describe("ConversationDao", () => {
  it("cleans expired SQLite conversations and messages", () => {
    const { conversationDao, message } = createDao();
    conversationDao.appendMessage({ conversationId: "conv_1", message: message("hello sqlite") });

    const result = conversationDao.deleteExpired(daysFromNow(1));

    expect(result).toEqual({ conversationsDeleted: 1, messagesDeleted: 1 });
    expect(conversationDao.get("conv_1")).toBeUndefined();
    expect(conversationDao.loadAll("conv_1")).toHaveLength(0);
  });

  it("ensure extends an existing conversation and keeps its visitor and creation time", () => {
    const { conversationDao, record } = createDao();
    const later = daysFromNow(2).toISOString();

    const extended = conversationDao.ensure({
      id: record.id,
      visitorId: "visitor_other",
      createdAt: later,
      updatedAt: later,
      expiresAt: later,
    });

    expect(extended).toEqual({ ...record, updatedAt: later, expiresAt: later });
    expect(conversationDao.get(record.id)).toEqual(extended);
  });

  it("returns the latest messages oldest first, also when they share a timestamp", () => {
    const { conversationDao, message } = createDao();
    for (const content of ["one", "two", "three"]) {
      conversationDao.appendMessage({ conversationId: "conv_1", message: message(content) });
    }

    const contents = (messages: { content: string }[]) => messages.map(({ content }) => content);
    expect(contents(conversationDao.loadRecent({ conversationId: "conv_1", limit: 2 }))).toEqual(["two", "three"]);
    expect(contents(conversationDao.loadAll("conv_1"))).toEqual(["one", "two", "three"]);
  });
});

function createDao() {
  const conversationDao = createConversationDao(openDatabase(":memory:"));
  const createdAt = new Date().toISOString();
  const record = conversationDao.ensure({
    id: "conv_1",
    visitorId: "visitor_1",
    createdAt,
    updatedAt: createdAt,
    expiresAt: createdAt,
  });
  const message = (content: string) => ({ role: "user" as const, content, createdAt });
  return { conversationDao, record, message };
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}
