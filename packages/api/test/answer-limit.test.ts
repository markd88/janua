import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { ChatChunk } from "../src/clients/llm/llm-types.js";
import type { Database } from "../src/db/database.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const REFUSAL = "I'm not able to answer that right now. Please leave your contact details and we'll follow up.";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Finds every message related, and counts what it is asked. */
class CountingLlm extends FakeLlmClient {
  calls = 0;
  override async *chat(): AsyncIterable<ChatChunk> {
    this.calls += 1;
    yield { content: JSON.stringify({ related: true, confidence: 1, reason: "Test" }), done: true };
  }
}

async function chat(app: Hono, message: string, { siteToken = "dev-site-token", id = "1" } = {}) {
  const response = await app.request("/api/chat", {
    method: "POST",
    body: JSON.stringify({ conversationId: `conv_${id}`, visitorId: `visitor_${id}`, siteToken, message }),
    headers: { "Content-Type": "application/json" },
  });
  const text = await response.text();
  return { status: response.status, text, events: [...text.matchAll(/^event: (\w+)/gm)].map(([, name]) => name) };
}

const countOf = (db: Database, metric: string) =>
  (
    db.$client.prepare("SELECT sum(count) AS count FROM daily_counts WHERE metric = ?").get(metric) as {
      count: number | null;
    }
  ).count ?? 0;

describe("the limit of answers per day", () => {
  it("shows the form at once when it is reached, without asking the model", async () => {
    const llm = new CountingLlm();
    const { app, db, services } = createTestApp({ llm, assistantSettings: { dailyAnswerLimit: 1 } });
    expect((await chat(app, "Where are you?")).text).not.toContain(REFUSAL);
    const callsBefore = llm.calls;

    const refused = await chat(app, "What do you sell?");

    expect(refused.status).toBe(200);
    expect(refused.events).toEqual(["token", "sources", "lead", "done"]);
    expect(refused.text).toContain(REFUSAL);
    expect(refused.text).toContain('"reason":"answer_limit"');
    expect(llm.calls).toBe(callsBefore);
    expect(services.conversationService.loadAll("conv_1").at(-1)).toMatchObject({
      role: "assistant",
      content: REFUSAL,
    });
    expect(countOf(db, "answer")).toBe(1);
    expect(countOf(db, "visitor_message")).toBe(2);
    expect(countOf(db, "lead_form_shown")).toBe(1);
  });

  it("makes no vector of a message that it refuses", async () => {
    const llm = new FakeEmbedder();
    vi.spyOn(llm, "chat").mockImplementation(() => new CountingLlm().chat());
    const { app } = createTestApp({ llm, assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");
    expect(llm.embedded).toContain("Where are you?");

    expect((await chat(app, "What do you sell?")).text).toContain(REFUSAL);

    expect(llm.embedded).not.toContain("What do you sell?");
  });

  it("counts each refused message once, and not its replay", async () => {
    const { app, db } = createTestApp({ llm: new CountingLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");

    await chat(app, "What do you sell?");
    expect((await chat(app, "What do you sell?")).text).toContain("deduplicated");
    await chat(app, "Are you open?");

    expect(countOf(db, "answer_limit_reached")).toBe(2);
  });

  it("shows the form again with the replay of a refusal, but not of an answer", async () => {
    const llm = new CountingLlm();
    const { app, db } = createTestApp({ llm, assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");
    expect((await chat(app, "Where are you?")).events).toEqual(["token", "sources", "done"]);
    await chat(app, "What do you sell?");
    const callsBefore = llm.calls;

    const replay = await chat(app, "What do you sell?");

    expect(replay.events).toEqual(["token", "sources", "lead", "done"]);
    expect(replay.text).toContain(REFUSAL);
    expect(replay.text).toContain('"reason":"answer_limit"');
    expect(replay.text).toContain("deduplicated");
    expect(llm.calls).toBe(callsBefore);
    const counts = ["visitor_message", "answer", "answer_limit_reached", "lead_form_shown"];
    expect(counts.map((metric) => countOf(db, metric))).toEqual([2, 1, 1, 1]);
  });

  it("counts a refused message once when it arrives twice at the same moment", async () => {
    const { app, db } = createTestApp({ llm: new CountingLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");

    await Promise.all([chat(app, "What do you sell?"), chat(app, "What do you sell?")]);

    expect(countOf(db, "answer_limit_reached")).toBe(1);
  });

  it("is passed only by the messages that are being answered when it is reached", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const llm = new CountingLlm();
    const respond = llm.chat.bind(llm);
    vi.spyOn(llm, "chat").mockImplementation(async function* () {
      await released;
      yield* respond();
    });
    const { app, db } = createTestApp({ llm, assistantSettings: { dailyAnswerLimit: 1 } });

    const together = ["1", "2", "3"].map((id) => chat(app, "Where are you?", { id }));
    await vi.waitFor(() => expect(llm.chat).toHaveBeenCalledTimes(3));
    release();
    for (const { text } of await Promise.all(together)) expect(text).not.toContain(REFUSAL);

    expect((await chat(app, "Where are you?", { id: "4" })).text).toContain(REFUSAL);
    expect(countOf(db, "answer")).toBe(3);
  });

  it("starts again at midnight UTC", async () => {
    let now = new Date("2026-01-01T23:59:59.999Z");
    const { app } = createTestApp({
      llm: new CountingLlm(),
      assistantSettings: { dailyAnswerLimit: 1 },
      now: () => now,
    });
    await chat(app, "Where are you?");
    expect((await chat(app, "What do you sell?")).text).toContain(REFUSAL);

    now = new Date("2026-01-02T00:00:00.000Z");
    expect((await chat(app, "Are you open?")).text).not.toContain(REFUSAL);
    expect((await chat(app, "Do you have parking?")).text).toContain(REFUSAL);
  });

  it("applies a change at once, and null is no limit", async () => {
    const { app } = createTestApp({ llm: new CountingLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");
    const path = "/api/admin/assistant-settings";
    const { settings, answersToday } = await (await app.request(path, { headers: adminHeaders() })).json();
    expect(answersToday).toBe(1);

    const body = JSON.stringify({ ...settings, dailyAnswerLimit: null });
    expect((await app.request(path, { method: "PUT", body, headers: adminHeaders() })).status).toBe(200);

    expect((await chat(app, "What do you sell?")).text).not.toContain(REFUSAL);
  });

  it("does not hide a wrong site token", async () => {
    const { app } = createTestApp({ llm: new CountingLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");

    expect((await chat(app, "What do you sell?", { siteToken: "wrong" })).status).toBe(401);
  });

  it("answers when today's count cannot be read", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp({ llm: new CountingLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "Where are you?");
    db.$client.exec("DROP TABLE daily_counts");

    const answer = await chat(app, "What do you sell?");

    expect(answer.events).toContain("done");
    expect(answer.text).not.toContain(REFUSAL);
    expect(errorLog.mock.calls.join()).toContain("daily_count.failed");
  });
});
