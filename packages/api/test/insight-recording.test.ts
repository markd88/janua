import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatChunk } from "../src/clients/llm/llm-types.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { createAnswerTimeDao } from "../src/insight/answer-time-dao.js";
import { createInsightService } from "../src/insight/insight-service.js";
import { chat, QuickLlm } from "./chat-fixtures.js";
import { createTestApp } from "./test-app.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const timesOf = (db: Database) =>
  db.$client
    .prepare("SELECT day, measure, up_to_ms, count, total_ms FROM answer_times ORDER BY measure, up_to_ms")
    .all();

function setUp({ now }: { now: () => Date }) {
  const db = openDatabase(":memory:");
  return { db, service: createInsightService({ answerTimeDao: createAnswerTimeDao(db), now }) };
}

/** Moves the clock before each answer, by the same time or by the next of several. Nothing really waits. */
class SlowLlm extends QuickLlm {
  constructor(private readonly waitsMs: number[]) {
    super();
  }

  override async *chat(): AsyncIterable<ChatChunk> {
    vi.setSystemTime(Date.now() + (this.waitsMs.shift() ?? 0));
    yield* super.chat();
  }
}

/** Finds the message related, and then breaks off in the middle of the answer. */
class BreakingLlm extends QuickLlm {
  private calls = 0;
  override async *chat(): AsyncIterable<ChatChunk> {
    this.calls += 1;
    yield* super.chat();
    if (this.calls > 1) throw new Error("down");
  }
}

/** Finds the message related, and then answers nothing. */
class SilentLlm extends QuickLlm {
  private calls = 0;
  override async *chat(): AsyncIterable<ChatChunk> {
    this.calls += 1;
    if (this.calls === 1) yield* super.chat();
  }
}

class OffTopicLlm extends QuickLlm {
  override async *chat(): AsyncIterable<ChatChunk> {
    yield { content: JSON.stringify({ related: false, confidence: 1, reason: "Test" }), done: true };
  }
}

describe("answer times", () => {
  it("adds answers up by day and by bucket", () => {
    let now = new Date("2026-01-01T23:59:59.999Z");
    const { service, db } = setUp({ now: () => now });
    service.recordAnswerTimes({ firstTokenMs: 1_000, completeMs: 60_001 });
    service.recordAnswerTimes({ firstTokenMs: 400, completeMs: 1_001 });
    now = new Date("2026-01-02T00:00:00.000Z");
    service.recordAnswerTimes({ firstTokenMs: 0, completeMs: 60_000 });

    expect(timesOf(db)).toEqual([
      { day: "2026-01-01", measure: "complete", up_to_ms: 0, count: 1, total_ms: 60_001 },
      { day: "2026-01-01", measure: "complete", up_to_ms: 2_000, count: 1, total_ms: 1_001 },
      { day: "2026-01-02", measure: "complete", up_to_ms: 60_000, count: 1, total_ms: 60_000 },
      { day: "2026-01-01", measure: "first_token", up_to_ms: 1_000, count: 2, total_ms: 1_400 },
      { day: "2026-01-02", measure: "first_token", up_to_ms: 1_000, count: 1, total_ms: 0 },
    ]);
  });

  it("records the times of an answer once, with the search and the check of the topic", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T12:00:00Z") });
    // The check of the topic, the answer, and the check whether to show the form.
    const { app, db } = createTestApp({ llm: new SlowLlm([700, 800, 900]) });

    expect(await chat(app, "What do you sell?")).toContain("event: done");

    expect(timesOf(db)).toEqual([
      { day: "2026-01-01", measure: "complete", up_to_ms: 3_000, count: 1, total_ms: 2_400 },
      { day: "2026-01-01", measure: "first_token", up_to_ms: 2_000, count: 1, total_ms: 1_500 },
    ]);
  });

  it("records no negative time when the clock is set back", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T12:00:00Z") });
    const { app, db } = createTestApp({ llm: new SlowLlm([-5_000]) });

    expect(await chat(app, "What do you sell?")).toContain("event: done");

    expect(timesOf(db)).toMatchObject([
      { measure: "complete", up_to_ms: 1_000, count: 1, total_ms: 0 },
      { measure: "first_token", up_to_ms: 1_000, count: 1, total_ms: 0 },
    ]);
  });

  it("records no time for a redirect", async () => {
    const { app, db } = createTestApp({ llm: new OffTopicLlm() });

    expect(await chat(app, "Who won the match?")).toContain("event: done");

    expect(timesOf(db)).toEqual([]);
  });

  it("records no time for a repeated message or a refusal at the limit", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    await chat(app, "What do you sell?");
    const before = timesOf(db);
    expect(before).toHaveLength(2);

    expect(await chat(app, "What do you sell?")).toContain("deduplicated");
    expect(await chat(app, "Where are you?")).toContain("answer_limit");

    expect(timesOf(db)).toEqual(before);
  });

  it("records no time for an answer that failed or is empty", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = createTestApp({ llm: new BreakingLlm() });
    const silent = createTestApp({ llm: new SilentLlm() });

    const brokenAnswer = await chat(broken.app, "What do you sell?");
    expect(brokenAnswer).toContain("event: token");
    expect(brokenAnswer).toContain("event: error");
    expect(await chat(silent.app, "What do you sell?")).toContain("event: done");

    expect(timesOf(broken.db)).toEqual([]);
    expect(timesOf(silent.db)).toEqual([]);
  });

  it("answers when nothing can be recorded", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp({ llm: new QuickLlm() });
    db.$client.exec("DROP TABLE answer_times");

    expect(await chat(app, "What do you sell?")).toContain("event: done");

    expect(errorLog.mock.calls.join()).toContain("insight.failed");
  });
});
