import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatChunk } from "../src/clients/llm/llm-types.js";
import { createDailyCountDao } from "../src/daily-count/daily-count-dao.js";
import { createDailyCountService } from "../src/daily-count/daily-count-service.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { createAnswerTimeDao } from "../src/insight/answer-time-dao.js";
import { createInsightService } from "../src/insight/insight-service.js";
import { createKnowledgeMatchDao } from "../src/insight/knowledge-match-dao.js";
import { createUnansweredQuestionDao } from "../src/insight/unanswered-question-dao.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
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

const matchesOf = (db: Database) =>
  db.$client.prepare("SELECT day, kind, key, label, count FROM knowledge_match_counts ORDER BY day, key").all();
const questionsOf = (db: Database) =>
  db.$client
    .prepare("SELECT day, id, question, count, turned_away FROM unanswered_questions ORDER BY day, question")
    .all();
const columnsOf = (db: Database, table: string) =>
  (db.$client.pragma(`table_info(${table})`) as Array<{ name: string }>).map(({ name }) => name);

const NOON = () => new Date("2026-01-01T12:00:00Z");

function setUp({ now }: { now: () => Date }) {
  const db = openDatabase(":memory:");
  const service = createInsightService({
    answerTimeDao: createAnswerTimeDao(db),
    knowledgeMatchDao: createKnowledgeMatchDao(db),
    unansweredQuestionDao: createUnansweredQuestionDao(db),
    dailyCountService: createDailyCountService({ dailyCountDao: createDailyCountDao(db), now }),
    now,
  });
  return { db, service };
}

/** Takes the next of these times for each answer, on a clock of its own. Nothing really waits. */
class SlowLlm extends QuickLlm {
  private elapsedMs = 5_000.25;
  readonly monotonicNow = () => this.elapsedMs;

  /** `clockJumpMs`: how far the system's clock is set during each answer. */
  constructor(
    private readonly waitsMs: number[],
    private readonly clockJumpMs = 0,
  ) {
    super();
  }

  override async *chat(): AsyncGenerator<ChatChunk> {
    this.elapsedMs += this.waitsMs.shift() ?? 0;
    if (this.clockJumpMs) vi.setSystemTime(Date.now() + this.clockJumpMs);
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

/** Finds no message related. What it writes for the visitor is missing, so Janua's own text is sent. */
class OffTopicLlm extends SlowLlm {
  override async *chat(): AsyncIterable<ChatChunk> {
    // Only for the time that it takes.
    await super.chat().next();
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

  it.each([
    [0, 1_000],
    [1_000, 1_000],
    [1_001, 2_000],
    [2_000, 2_000],
    [2_001, 3_000],
    [3_000, 3_000],
    [3_001, 5_000],
    [5_000, 5_000],
    [5_001, 8_000],
    [8_000, 8_000],
    [8_001, 13_000],
    [13_000, 13_000],
    [13_001, 20_000],
    [20_000, 20_000],
    [20_001, 30_000],
    [30_000, 30_000],
    [30_001, 60_000],
    [60_000, 60_000],
    [60_001, 0],
  ])("puts %i ms into the bucket %i", (ms, upToMs) => {
    const { service, db } = setUp({ now: NOON });
    service.recordAnswerTimes({ firstTokenMs: ms, completeMs: ms });

    expect(timesOf(db)).toMatchObject([
      { measure: "complete", up_to_ms: upToMs, total_ms: ms },
      { measure: "first_token", up_to_ms: upToMs, total_ms: ms },
    ]);
  });

  it("records both times of an answer or neither", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { service, db } = setUp({ now: NOON });
    db.$client.exec(
      `CREATE TRIGGER fail_complete BEFORE INSERT ON answer_times WHEN NEW.measure = 'complete'
       BEGIN SELECT RAISE(ABORT, 'full'); END`,
    );

    service.recordAnswerTimes({ firstTokenMs: 1, completeMs: 2 });

    expect(timesOf(db)).toEqual([]);
  });

  const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
  it.each([
    ["", 0],
    [", also when the clock is set forward", YEAR_MS],
    [", also when the clock is set back", -YEAR_MS],
  ])("records the times of an answer once, with the search and the check of the topic%s", async (_, jumpMs) => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON() });
    // The check of the topic, the answer, and the check whether to show the form.
    const llm = new SlowLlm([700.5, 800, 900], jumpMs);
    const { app, db } = createTestApp({ llm, now: NOON, monotonicNow: llm.monotonicNow });

    expect(await chat(app, "What do you sell?")).toContain("event: done");

    // In whole milliseconds.
    expect(timesOf(db)).toEqual([
      { day: "2026-01-01", measure: "complete", up_to_ms: 3_000, count: 1, total_ms: 2_401 },
      { day: "2026-01-01", measure: "first_token", up_to_ms: 2_000, count: 1, total_ms: 1_501 },
    ]);
  });

  it("records the time of a redirect, which is complete with its first words", async () => {
    const llm = new OffTopicLlm([1_500]);
    const { app, db } = createTestApp({ llm, now: NOON, monotonicNow: llm.monotonicNow });

    expect(await chat(app, "Tell me a joke")).toContain("event: done");

    expect(timesOf(db)).toEqual([
      { day: "2026-01-01", measure: "complete", up_to_ms: 2_000, count: 1, total_ms: 1_500 },
      { day: "2026-01-01", measure: "first_token", up_to_ms: 2_000, count: 1, total_ms: 1_500 },
    ]);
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
    for (const table of ["answer_times", "knowledge_match_counts", "unanswered_questions"]) {
      db.$client.exec(`DROP TABLE ${table}`);
    }

    expect(await chat(app, "Do you ship to Canada?")).toContain("event: done");
    expect(await chat(app, "What services do you offer?")).toContain("event: done");

    const logged = errorLog.mock.calls.join();
    for (const step of ["times", "match", "question"]) expect(logged).toContain(`"step":"${step}"`);
    expect(logged).toContain("insight.failed");
    expect(logged).not.toMatch(/canada|ship|services/i);
  });

  it("turns a question away as usual when nothing can be recorded", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db, services } = createTestApp({ llm: new OffTopicLlm([]) });
    for (const table of ["answer_times", "unanswered_questions"]) db.$client.exec(`DROP TABLE ${table}`);

    const answer = await chat(app, "Do you offer scuba diving lessons?");

    expect(answer).toContain("event: done");
    expect(answer).not.toContain("event: error");
    expect(services.conversationService.loadAll("conv_1").map(({ role }) => role)).toEqual(["user", "assistant"]);
    const logged = errorLog.mock.calls.map(([line]) => JSON.parse(String(line)) as { step: string });
    expect(logged.map(({ step }) => step).sort()).toEqual(["question", "times"]);
    expect(JSON.stringify(logged)).not.toMatch(/scuba/i);
  });
});

describe("questions without an answer", () => {
  it("keeps a question that nothing covers, and counts it again on the same day", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm(), now: NOON });
    await chat(app, "Do you ship to Canada?", { conversationId: "conv_1" });
    await chat(app, "do you ship to canada", { conversationId: "conv_2" });

    expect(questionsOf(db)).toEqual([
      { day: "2026-01-01", id: expect.any(String), question: "do you ship to canada", count: 2, turned_away: 0 },
    ]);
    expect(matchesOf(db)).toEqual([]);
  });

  it("stores no conversation, visitor or time of a question", () => {
    const db = openDatabase(":memory:");
    expect(columnsOf(db, "unanswered_questions")).toEqual(["day", "id", "question", "count", "turned_away"]);
  });

  it("masks an address and a number before it stores the question", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm(), now: NOON });
    await chat(app, "Do you ship to Canada? ada+shop@mail.example.com, 0044 20 7946 0958");

    expect(questionsOf(db)).toMatchObject([{ question: "Do you ship to Canada? [email], [number]" }]);
  });

  it.each(["When do you close?", "hello"])("keeps nothing of %s", async (message) => {
    const { app, db } = createTestApp({ llm: new QuickLlm() });

    expect(await chat(app, message)).toContain("event: done");

    expect(questionsOf(db)).toEqual([]);
    expect(matchesOf(db)).toEqual([]);
  });

  it("keeps a question that the assistant turned away, and says so", async () => {
    const { app, db } = createTestApp({ llm: new OffTopicLlm([]), now: NOON });

    expect(await chat(app, "Do you offer scuba diving lessons? ada@example.com")).toContain("event: done");

    expect(questionsOf(db)).toMatchObject([
      { day: "2026-01-01", question: "Do you offer scuba diving lessons? [email]", count: 1, turned_away: 1 },
    ]);
    expect(matchesOf(db)).toEqual([]);
  });

  // "Lol" is no question, and the business basics have the opening hours.
  it.each(["lol", "Tell me a joke", "When do you close?"])(
    "keeps nothing of %s when it is turned away",
    async (text) => {
      const { app, db } = createTestApp({ llm: new OffTopicLlm([]) });

      expect(await chat(app, text)).toContain("event: done");

      expect(questionsOf(db)).toEqual([]);
    },
  );

  it("keeps nothing of a question that is turned away although something matched by meaning", () => {
    const { db, service } = setUp({ now: NOON });
    const bestMatch = { kind: "faq", key: "qa_1", label: "Diving" } as const;
    service.recordTurnedAway({ message: "Do you dive?", bestMatch, isCoveredByBusinessInfo: false });

    expect(questionsOf(db)).toEqual([]);
    expect(matchesOf(db)).toEqual([]);
  });

  it.each([
    ["answered first", ["recordAnswered", "recordTurnedAway"]],
    ["turned away first", ["recordTurnedAway", "recordAnswered"]],
  ] as const)("has one row for a question that was treated both ways: %s", (_, steps) => {
    const { db, service } = setUp({ now: NOON });
    const asked = { message: "Do you dive?", bestMatch: null, isCoveredByBusinessInfo: false };
    for (const step of steps) service[step](asked);

    expect(questionsOf(db)).toMatchObject([{ question: "Do you dive?", count: 2, turned_away: 1 }]);
  });

  it("no longer turns a question away that has an answer", async () => {
    const { app, db, services } = createTestApp({ llm: new OffTopicLlm([]), now: NOON });
    await chat(app, "Do you offer scuba diving lessons?");
    const [{ question }] = questionsOf(db) as [{ question: string }];
    services.knowledgeService.createQaPair({ question, answer: "Yes, on Sundays.", tags: [] });

    await chat(app, "Do you offer scuba diving lessons?", { conversationId: "conv_2" });

    expect(matchesOf(db)).toMatchObject([{ kind: "faq", label: question, count: 1 }]);
    expect(questionsOf(db)).toMatchObject([{ count: 1 }]);
  });

  it("keeps nothing of a repeated message, a refusal at the limit, or an answer that failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const limited = createTestApp({ llm: new QuickLlm(), assistantSettings: { dailyAnswerLimit: 1 } });
    const broken = createTestApp({ llm: new BreakingLlm() });
    const silent = createTestApp({ llm: new SilentLlm() });

    await chat(limited.app, "Do you ship to Canada?");
    expect(await chat(limited.app, "Do you ship to Canada?")).toContain("deduplicated");
    expect(await chat(limited.app, "Do you ship to Mexico?")).toContain("answer_limit");
    expect(await chat(broken.app, "Do you ship to Canada?")).toContain("event: error");
    expect(await chat(silent.app, "Do you ship to Canada?")).toContain("event: done");

    expect(questionsOf(limited.db)).toMatchObject([{ question: "Do you ship to Canada?", count: 1 }]);
    for (const { db } of [broken, silent]) expect(questionsOf(db)).toEqual([]);
  });

  it("keeps 200 different questions a day, and still counts those", () => {
    let now = NOON();
    const { db, service } = setUp({ now: () => now });
    const ask = (message: string) =>
      service.recordAnswered({ message, bestMatch: null, isCoveredByBusinessInfo: false });
    for (let index = 0; index < 201; index += 1) ask(`Do you ship parcel ${index}?`);
    ask("Do you ship parcel 0?");

    expect(questionsOf(db)).toHaveLength(200);
    expect(questionsOf(db)).toContainEqual(expect.objectContaining({ question: "Do you ship parcel 0?", count: 2 }));
    expect(questionsOf(db)).not.toContainEqual(expect.objectContaining({ question: "Do you ship parcel 200?" }));

    now = new Date("2026-01-02T00:00:00Z");
    ask("Do you ship parcel 200?");
    expect(questionsOf(db)).toHaveLength(201);
  });

  it("leaves room for other questions when many different ones are turned away", () => {
    const { db, service } = setUp({ now: NOON });
    const asked = (message: string) => ({ message, bestMatch: null, isCoveredByBusinessInfo: false });
    for (let index = 0; index < 200; index += 1) service.recordTurnedAway(asked(`Do you like joke ${index}?`));
    expect(questionsOf(db)).toHaveLength(100);
    // One that is there is still counted.
    service.recordTurnedAway(asked("Do you like joke 0?"));
    expect(questionsOf(db)).toContainEqual(expect.objectContaining({ question: "Do you like joke 0?", count: 2 }));

    for (let index = 0; index < 101; index += 1) service.recordAnswered(asked(`Do you ship parcel ${index}?`));

    expect(questionsOf(db)).toHaveLength(200);
    expect(questionsOf(db)).toContainEqual(expect.objectContaining({ question: "Do you ship parcel 99?" }));
    expect(questionsOf(db)).not.toContainEqual(expect.objectContaining({ question: "Do you ship parcel 100?" }));
  });

  it("keeps questions that are turned away only while the day has room for any", () => {
    const { db, service } = setUp({ now: NOON });
    const asked = (message: string) => ({ message, bestMatch: null, isCoveredByBusinessInfo: false });
    for (let index = 0; index < 150; index += 1) service.recordAnswered(asked(`Do you ship parcel ${index}?`));
    for (let index = 0; index < 100; index += 1) service.recordTurnedAway(asked(`Do you like joke ${index}?`));

    expect(questionsOf(db)).toHaveLength(200);
    expect(questionsOf(db)).toContainEqual(expect.objectContaining({ question: "Do you like joke 49?" }));
  });
});

describe("what questions match", () => {
  it("counts the best match once, and does not keep the question", async () => {
    const { app, db, services } = createTestApp({ llm: new QuickLlm(), now: NOON });
    const faq = services.knowledgeService.createQaPair({
      question: "Do you ship to Canada?",
      answer: "Yes.",
      tags: [],
    });
    await services.sourceService.add({ type: "text", name: "Notes", text: "We ship to Canada by post." });

    await chat(app, "Do you ship to Canada?");

    expect(matchesOf(db)).toEqual([
      { day: "2026-01-01", kind: "faq", key: faq.id, label: "Do you ship to Canada?", count: 1 },
    ]);
    expect(questionsOf(db)).toEqual([]);
  });

  it("keeps the count and the label of an FAQ that was deleted", async () => {
    const { app, db, services } = createTestApp({ llm: new QuickLlm(), now: NOON });
    const faq = services.knowledgeService.createQaPair({
      question: "Do you ship to Canada?",
      answer: "Yes.",
      tags: [],
    });
    await chat(app, "Do you ship to Canada?");
    services.knowledgeService.deleteQaPair(faq.id);
    await chat(app, "Do you ship to Canada?", { conversationId: "conv_2" });

    expect(matchesOf(db)).toMatchObject([{ key: faq.id, label: "Do you ship to Canada?", count: 1 }]);
    expect(questionsOf(db)).toMatchObject([{ question: "Do you ship to Canada?", count: 1 }]);
  });

  it("keeps the label of a page as it is now", async () => {
    const { app, db } = createTestApp({ llm: new QuickLlm(), now: NOON });
    const pageUrl = "https://shop.example/shipping";
    const { id } = createSourceDao(db).create({
      type: "website",
      name: "shop.example",
      url: "https://shop.example/",
      status: "ready",
    });
    const setTitle = (pageTitle: string) =>
      createPassageDao(db).replaceForSource(id, [{ pageUrl, pageTitle, heading: "", content: "We ship to Canada." }]);

    setTitle("Shipping");
    await chat(app, "Do you ship to Canada?");
    setTitle("Delivery");
    await chat(app, "Do you ship to Canada?", { conversationId: "conv_2" });

    expect(matchesOf(db)).toEqual([{ day: "2026-01-01", kind: "page", key: pageUrl, label: "Delivery", count: 2 }]);
  });
});

it("deletes questions after 30 days and matches after 90", () => {
  let now = NOON();
  const { db, service } = setUp({ now: () => now });
  for (const daysBefore of [0, 29, 30, 89, 90]) {
    now = new Date(NOON().getTime() - daysBefore * 24 * 60 * 60 * 1000);
    const answered = { message: "Do you ship to Canada?", isCoveredByBusinessInfo: false };
    service.recordAnswered({ ...answered, bestMatch: null });
    service.recordAnswered({ ...answered, bestMatch: { kind: "faq", key: "qa_1", label: "Shipping" } });
  }
  now = NOON();

  expect(service.cleanupExpired()).toEqual({ questionsDeleted: 3, matchesDeleted: 1 });

  expect(questionsOf(db)).toMatchObject([{ day: "2025-12-03" }, { day: "2026-01-01" }]);
  expect(matchesOf(db)).toHaveLength(4);
  expect(service.cleanupExpired()).toEqual({ questionsDeleted: 0, matchesDeleted: 0 });
});

it.each([
  ["unanswered_questions", "cleanup_questions", { matchesDeleted: 1 }],
  ["knowledge_match_counts", "cleanup_matches", { questionsDeleted: 1 }],
])("still cleans up the rest when %s cannot be cleaned up", (table, step, result) => {
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  let now = new Date("2025-01-01T12:00:00Z");
  const { db, service } = setUp({ now: () => now });
  const answered = { message: "Do you ship to Canada?", isCoveredByBusinessInfo: false };
  service.recordAnswered({ ...answered, bestMatch: null });
  service.recordAnswered({ ...answered, bestMatch: { kind: "faq", key: "qa_1", label: "Shipping" } });
  now = NOON();
  db.$client.exec(`CREATE TRIGGER refuse BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, 'full'); END`);

  expect(service.cleanupExpired()).toEqual(result);

  expect(errorLog).toHaveBeenCalledTimes(1);
  expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({ event: "insight.failed", step });
});
