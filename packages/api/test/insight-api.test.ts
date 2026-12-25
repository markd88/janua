import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyMetric } from "../src/daily-count/daily-count-types.js";
import type { Database } from "../src/db/database.js";
import type { Insights, UnansweredQuestion } from "../src/insight/insight-types.js";
import type { Page } from "../src/common/http/pagination.js";
import { chat, QuickLlm } from "./chat-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

let app: Hono;
let db: Database;
let services: ReturnType<typeof createTestApp>["services"];

beforeEach(() => {
  ({ app, db, services } = createTestApp({ llm: new QuickLlm(), now: () => new Date("2026-01-31T12:00:00Z") }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const INSIGHTS = "/api/admin/insights";
const QUESTIONS = "/api/admin/unanswered-questions";

const request = (path: string, method = "GET") => app.request(path, { method, headers: adminHeaders() });
async function get<T>(path: string): Promise<T> {
  const response = await request(path);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}
const getInsights = (query = "") => get<Insights>(`${INSIGHTS}${query}`);
const listQuestions = (query = "") => get<Page<UnansweredQuestion>>(`${QUESTIONS}${query}`);

function count(day: string, counts: Partial<Record<DailyMetric, number>>): void {
  const insert = db.$client.prepare("INSERT INTO daily_counts (day, metric, count) VALUES (?, ?, ?)");
  for (const [metric, value] of Object.entries(counts)) insert.run(day, metric, value);
}
function match(day: string, kind: "faq" | "page" | "text", key: string, label: string, value: number): void {
  db.$client
    .prepare("INSERT INTO knowledge_match_counts (day, kind, key, label, count) VALUES (?, ?, ?, ?, ?)")
    .run(day, kind, key, label, value);
}
function ask(day: string, id: string, value: number, question = `${id}?`, isTurnedAway = false): void {
  db.$client
    .prepare("INSERT INTO unanswered_questions (day, id, question, count, turned_away) VALUES (?, ?, ?, ?, ?)")
    .run(day, id, question, value, Number(isTurnedAway));
}

describe("GET /api/admin/insights", () => {
  it("shows the counts of an installation from before the page", async () => {
    count("2026-01-29", { conversation_started: 12, lead_captured: 2, lead_form_shown: 4 });
    count("2026-01-31", { conversation_started: 1, lead_captured: 1, answer: 7 });

    expect(await getInsights("?days=7")).toMatchObject({
      from: "2026-01-25",
      to: "2026-01-31",
      countedSince: "2026-01-29",
      matchedSince: null,
      topMatches: [],
      totals: { conversations: 13, newLeads: 3, leadFormsShown: 4 },
    });
  });

  it("gives null for the days before the first count, and 0 for a day on which nothing happened", async () => {
    count("2026-01-29", { conversation_started: 12 });

    expect((await getInsights("?days=7")).days).toEqual([
      { day: "2026-01-25", conversations: null, newLeads: null },
      { day: "2026-01-26", conversations: null, newLeads: null },
      { day: "2026-01-27", conversations: null, newLeads: null },
      { day: "2026-01-28", conversations: null, newLeads: null },
      { day: "2026-01-29", conversations: 12, newLeads: 0 },
      { day: "2026-01-30", conversations: 0, newLeads: 0 },
      { day: "2026-01-31", conversations: 0, newLeads: 0 },
    ]);
  });

  it("knows nothing of any day when nothing was ever counted", async () => {
    const { countedSince, days, totals } = await getInsights("?days=7");

    expect(countedSince).toBeNull();
    expect(days.every(({ conversations, newLeads }) => conversations === null && newLeads === null)).toBe(true);
    expect(totals).toEqual({ conversations: 0, newLeads: 0, leadFormsShown: 0 });
  });

  it("leaves out what is older than the period, but says since when there are numbers", async () => {
    count("2026-01-24", { conversation_started: 5, lead_captured: 5, lead_form_shown: 5 });
    match("2026-01-24", "faq", "qa_1", "Parking", 5);
    count("2026-01-25", { conversation_started: 1 });
    match("2026-01-25", "faq", "qa_1", "Parking", 1);

    expect(await getInsights("?days=7")).toMatchObject({
      countedSince: "2026-01-24",
      totals: { conversations: 1, newLeads: 0, leadFormsShown: 0 },
      matchedSince: "2026-01-24",
      topMatches: [{ label: "Parking", count: 1 }],
    });
  });

  it("adds up the matches of the period, the ten most frequent first", async () => {
    const pageUrl = "https://shop.example/parking";
    match("2026-01-31", "page", pageUrl, "Parking", 4);
    match("2026-01-30", "page", pageUrl, "Where to park", 9);
    match("2026-01-30", "faq", "qa_1", "Do you take walk-ins?", 12);
    for (let index = 1; index <= 9; index += 1)
      match("2026-01-30", "text", `text_${index}`, `Text ${index}`, 11 - index);

    const { topMatches } = await getInsights();

    expect(topMatches).toHaveLength(10);
    expect(topMatches.slice(0, 3)).toEqual([
      { kind: "page", label: "Parking", url: pageUrl, count: 13 },
      { kind: "faq", label: "Do you take walk-ins?", url: null, count: 12 },
      { kind: "text", label: "Text 1", url: null, count: 10 },
    ]);
    expect(topMatches.at(-1)).toMatchObject({ label: "Text 8" });
  });

  it("still names an FAQ that was deleted", async () => {
    const faq = services.knowledgeService.createQaPair({
      question: "Do you ship to Canada?",
      answer: "Yes.",
      tags: [],
    });
    await chat(app, "Do you ship to Canada?");
    services.knowledgeService.deleteQaPair(faq.id);

    expect(await getInsights("?days=7")).toMatchObject({
      totals: { conversations: 1 },
      topMatches: [{ kind: "faq", label: "Do you ship to Canada?", url: null, count: 1 }],
    });
  });

  it("has 30 days unless told otherwise, or 90", async () => {
    expect(await getInsights()).toMatchObject({ from: "2026-01-02", to: "2026-01-31" });
    expect((await getInsights()).days).toHaveLength(30);
    expect((await getInsights("?days=90")).days).toHaveLength(90);
  });

  it.each(["31", "0", "-7", "07", "7.0", "", "all", "7&days=30"])("refuses days=%s", async (days) => {
    const response = await request(`${INSIGHTS}?days=${days}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "REQUEST_INVALID", message: expect.stringContaining("days") },
    });
  });
});

describe("GET /api/admin/unanswered-questions", () => {
  it("lists each question once, over all its days of the last 30", async () => {
    ask("2026-01-10", "a", 1, "Ship to Canada?");
    ask("2026-01-31", "a", 2, "Do you ship to Canada?");
    ask("2026-01-20", "b", 3, "Are you open on Christmas?");
    ask("2026-01-02", "d", 1);
    ask("2026-01-01", "c", 9);
    ask("2026-01-01", "a", 9);

    expect(await listQuestions()).toEqual({
      items: [
        { id: "a", question: "Do you ship to Canada?", count: 3, lastAskedOn: "2026-01-31", isTurnedAway: false },
        { id: "b", question: "Are you open on Christmas?", count: 3, lastAskedOn: "2026-01-20", isTurnedAway: false },
        { id: "d", question: "d?", count: 1, lastAskedOn: "2026-01-02", isTurnedAway: false },
      ],
      pagination: { page: 1, limit: 20, total: 3 },
    });
  });

  it("says whether a question was turned away on any of these days, with its newest text", async () => {
    ask("2026-01-30", "a", 1, "do you dive", true);
    ask("2026-01-31", "a", 1, "Do you dive?");
    // The other way round, and so stored in another order.
    ask("2026-01-31", "b", 1, "Do you ski?", true);
    ask("2026-01-30", "b", 1, "do you ski");
    ask("2026-01-01", "c", 1, "Do you surf?", true);
    ask("2026-01-31", "c", 1, "Do you surf?");

    expect((await listQuestions()).items).toMatchObject([
      { question: "Do you dive?", count: 2, isTurnedAway: true },
      { question: "Do you ski?", count: 2, isTurnedAway: true },
      { question: "Do you surf?", count: 1, isTurnedAway: false },
    ]);
  });

  it("does not show in which order the questions of a day came", async () => {
    // The IDs are in the order of arrival here, and the texts are not.
    ask("2026-01-31", "1", 1, "Is there parking?");
    ask("2026-01-31", "2", 1, "Do you ship to Canada?");
    ask("2026-01-31", "3", 1, "Can I bring a dog?");

    const { items } = await listQuestions();

    expect(items.map(({ question }) => question)).toEqual([
      "Can I bring a dog?",
      "Do you ship to Canada?",
      "Is there parking?",
    ]);
  });

  it("gives a page at a time", async () => {
    for (const id of ["a", "b", "c"]) ask("2026-01-31", id, 1);

    expect(await listQuestions("?page=2&limit=2")).toMatchObject({
      items: [{ id: "c" }],
      pagination: { page: 2, limit: 2, total: 3 },
    });
    expect((await request(`${QUESTIONS}?limit=101`)).status).toBe(400);
  });
});

describe("DELETE /api/admin/unanswered-questions/{id}", () => {
  it("deletes a question from every day and nothing else, and says 404 the second time", async () => {
    ask("2026-01-01", "a", 1);
    ask("2026-01-30", "a", 1);
    ask("2026-01-31", "a", 1);
    ask("2026-01-31", "ab", 1);
    match("2026-01-31", "faq", "a", "Parking", 1);

    const deleted = await request(`${QUESTIONS}/a`, "DELETE");
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    const again = await request(`${QUESTIONS}/a`, "DELETE");
    expect(again.status).toBe(404);
    expect(await again.json()).toEqual({ error: { code: "NOT_FOUND", message: "Question not found" } });
    expect((await request(`${QUESTIONS}/%25`, "DELETE")).status).toBe(404);

    expect(db.$client.prepare("SELECT day, id FROM unanswered_questions").all()).toEqual([
      { day: "2026-01-31", id: "ab" },
    ]);
    expect((await getInsights()).topMatches).toHaveLength(1);
  });

  it("deletes a question by the ID that the list gave, and lists it again when somebody asks it again", async () => {
    await chat(app, "Do you ship to Canada?");
    const [{ id }] = (await listQuestions()).items;

    expect((await request(`${QUESTIONS}/${id}`, "DELETE")).status).toBe(204);
    expect((await listQuestions()).items).toEqual([]);

    await chat(app, "Do you ship to Canada?", { conversationId: "conv_2" });
    expect((await listQuestions()).items).toEqual([
      { id, question: "Do you ship to Canada?", count: 1, lastAskedOn: "2026-01-31", isTurnedAway: false },
    ]);
  });
});

it.each([
  ["GET", INSIGHTS],
  ["GET", QUESTIONS],
  ["DELETE", `${QUESTIONS}/a`],
])("answers only a signed-in merchant: %s %s", async (method, path) => {
  ask("2026-01-31", "a", 1);

  expect((await app.request(path, { method })).status).toBe(401);

  expect(db.$client.prepare("SELECT id FROM unanswered_questions").all()).toHaveLength(1);
});

it.each([
  ["daily_counts", "GET", INSIGHTS],
  ["knowledge_match_counts", "GET", INSIGHTS],
  ["unanswered_questions", "GET", QUESTIONS],
  ["unanswered_questions", "DELETE", `${QUESTIONS}/a`],
])("answers 500 without details when %s cannot be read: %s %s", async (table, method, path) => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  db.$client.exec(`DROP TABLE ${table}`);

  const response = await request(path, method);

  expect(response.status).toBe(500);
  const text = await response.text();
  expect(JSON.parse(text)).toMatchObject({ error: { code: "SERVER_ERROR" } });
  expect(text).not.toMatch(/sql|table|daily_counts|knowledge_match|unanswered/i);
});

it.each([
  ["deleted", 204, adminHeaders()],
  ["refused", 401, undefined],
  ["broken", 500, adminHeaders()],
])("keeps the ID, which comes from the words of the question, out of the log: %s", async (_, status, headers) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  ({ app, db } = createTestApp({ requestLogging: true, now: () => new Date("2026-01-31T12:00:00Z") }));
  ask("2026-01-31", "hash_of_the_words", 1);
  if (status === 500) db.$client.exec("DROP TABLE unanswered_questions");

  const response = await app.request(`${QUESTIONS}/hash_of_the_words`, { method: "DELETE", headers });

  expect(response.status).toBe(status);
  expect(JSON.parse(log.mock.calls.at(-1)?.[0] as string)).toMatchObject({ path: `${QUESTIONS}/:id`, status });
  expect(JSON.stringify([log.mock.calls, errorLog.mock.calls])).not.toContain("hash_of_the_words");
  // Any other path is logged as it is: the ID of a lead says nothing by itself.
  await app.request("/api/admin/leads/lead_1", { method: "DELETE", headers: adminHeaders() });
  expect(JSON.parse(log.mock.calls.at(-1)?.[0] as string)).toMatchObject({ path: "/api/admin/leads/lead_1" });
});
