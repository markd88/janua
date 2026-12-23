import { describe, expect, it } from "vitest";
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
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["user", "assistant"]);
  });
});
