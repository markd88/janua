import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import { reportModelFailures } from "../src/clients/llm/report-model-failures.js";
import { LlmRequestError, type ChatChunk } from "../src/clients/llm/llm-types.js";
import { createDailyCountDao } from "../src/daily-count/daily-count-dao.js";
import { createDailyCountService } from "../src/daily-count/daily-count-service.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { chat, post, QuickLlm } from "./chat-fixtures.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { submitLead } from "./lead-fixtures.js";
import { createTestApp } from "./test-app.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const rowsOf = (db: Database) =>
  db.$client.prepare("SELECT day, metric, count FROM daily_counts ORDER BY day, metric").all() as Array<{
    day: string;
    metric: string;
    count: number;
  }>;
const countsOf = (db: Database) => Object.fromEntries(rowsOf(db).map(({ metric, count }) => [metric, count]));

class BrokenLlm extends FakeLlmClient {
  constructor(private readonly failure = new Error("down")) {
    super();
  }

  // eslint-disable-next-line require-yield
  override async *chat(): AsyncIterable<ChatChunk> {
    throw this.failure;
  }
}

describe("daily counts", () => {
  it("adds up each metric for each day, in UTC", () => {
    const db = openDatabase(":memory:");
    let now = new Date("2026-01-01T23:59:59.999Z");
    const service = createDailyCountService({ dailyCountDao: createDailyCountDao(db), now: () => now });

    service.count("answer");
    service.count("answer");
    service.count("lead_captured");
    now = new Date("2026-01-02T00:00:00.000Z");
    expect(service.countToday("answer")).toBe(0);
    service.count("answer");

    expect(service.countToday("answer")).toBe(1);
    expect(service.countToday("lead_captured")).toBe(0);
    expect(rowsOf(db)).toEqual([
      { day: "2026-01-01", metric: "answer", count: 2 },
      { day: "2026-01-01", metric: "lead_captured", count: 1 },
      { day: "2026-01-02", metric: "answer", count: 1 },
    ]);
  });

  it("counts a conversation once, at its first message, and not when the widget is opened", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    expect((await post(app, "/api/conversation/restore", {})).status).toBe(200);
    expect(countsOf(db)).toEqual({});

    await chat(app, "What do you sell?");
    await chat(app, "Where are you?");

    expect(countsOf(db)).toEqual({ conversation_started: 1, visitor_message: 2, answer: 2 });
  });

  it("does not count a repeated message and the replay of its answer", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    await chat(app, "What do you sell?");

    expect(await chat(app, "What do you sell?")).toContain("deduplicated");

    expect(countsOf(db)).toEqual({ conversation_started: 1, visitor_message: 1, answer: 1 });
  });

  it("counts the form when the widget is told to show it, and a lead once", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    await chat(app, "I am interested in a massage.");
    const form = { conversationId: "conv_1", name: "Ada", message: "Call me" };

    await submitLead(app, form);
    await submitLead(app, { ...form, message: "Call me tomorrow" });

    expect(countsOf(db)).toEqual({
      conversation_started: 1,
      visitor_message: 1,
      answer: 1,
      lead_form_shown: 1,
      lead_captured: 1,
    });
  });

  it("counts a conversation that begins with the form, but no lead when the form updates one", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    const form = { name: "Ada", email: "ada@example.com", message: "Call me" };

    await submitLead(app, { ...form, conversationId: "conv_1" });
    await submitLead(app, { ...form, conversationId: "conv_2" });

    expect(countsOf(db)).toEqual({ conversation_started: 2, lead_captured: 1 });
  });

  it("counts a redirect as an answer", async () => {
    const llm = new QuickLlm();
    vi.spyOn(llm, "chat").mockImplementation(async function* () {
      yield { content: JSON.stringify({ related: false, confidence: 1, reason: "Test" }), done: true };
    });
    const { app, db } = createTestApp({ llm });

    await chat(app, "Who won the match?");

    expect(llm.chat).toHaveBeenCalledTimes(1);
    expect(countsOf(db)).toEqual({ conversation_started: 1, visitor_message: 1, answer: 1 });
  });

  it("counts every request to the model that fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp({ llm: new BrokenLlm() });

    // The check of the topic, and then the answer.
    expect(await chat(app, "What do you sell?")).toContain("event: error");

    expect(countsOf(db)).toEqual({
      conversation_started: 1,
      visitor_message: 1,
      model_failure: 2,
      model_failure_other: 2,
    });
  });

  describe.each([
    ["a wrong key", new LlmRequestError("Refused", { status: 401 }), "model_failure_refused"],
    [
      "a refused connection",
      new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) }),
      "model_failure_unreachable",
    ],
  ])("with %s", (_, failure, metric) => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("counts why an answer failed", async () => {
      const { app, db } = createTestApp({ llm: new BrokenLlm(failure) });

      expect(await chat(app, "What do you sell?")).toContain("event: error");

      expect(countsOf(db)).toEqual({ conversation_started: 1, visitor_message: 1, model_failure: 2, [metric]: 2 });
    });

    it("counts why a vector failed", async () => {
      const llm = new FakeEmbedder();
      llm.failure = failure;
      const { db, services } = createTestApp({ llm });

      await services.jobService.whenIdle("embedding");

      expect(countsOf(db)).toEqual({ model_failure: 1, [metric]: 1 });
    });
  });

  it("answers and stores leads when nothing can be counted", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    db.$client.exec("DROP TABLE daily_counts");

    expect(await chat(app, "What do you sell?")).toContain("event: done");
    await submitLead(app, { conversationId: "conv_2", name: "Ada", message: "Call me" });

    expect(errorLog.mock.calls.join()).toContain("daily_count.failed");
  });
});

describe("reportModelFailures", () => {
  it("reports a vector that fails or takes too long, but not one that Janua gave up", async () => {
    const onFailure = vi.fn();
    const llm = new FakeEmbedder();
    const { embed } = reportModelFailures(llm, onFailure);
    llm.failure = new Error("down");

    await expect(embed!(["a"], "document")).rejects.toThrow("down");
    expect(onFailure).toHaveBeenCalledTimes(1);
    await expect(embed!(["a"], "document", AbortSignal.abort(new Error("stopped")))).rejects.toThrow();
    expect(onFailure).toHaveBeenCalledTimes(1);
    const late = AbortSignal.abort(new DOMException("Too late", "TimeoutError"));
    await expect(embed!(["a"], "document", late)).rejects.toThrow();
    expect(onFailure.mock.calls).toEqual([["other"], ["timeout"]]);
  });

  it("does not report an answer that nobody reads to its end, and leaves out what the client does not have", async () => {
    const onFailure = vi.fn();
    const llm = reportModelFailures(new FakeLlmClient(), onFailure);

    for await (const chunk of llm.chat([{ role: "user", content: "Hi" }])) if (chunk.content) break;

    expect(onFailure).not.toHaveBeenCalled();
    expect(llm.embed).toBeUndefined();
    expect(llm.embeddingModel).toBeUndefined();
  });
});
