import type { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DailyMetric } from "../src/daily-count/daily-count-types.js";
import type { Database } from "../src/db/database.js";
import type { AnswerMeasure, ModelStatus } from "../src/insight/insight-types.js";
import { chat, QuickLlm } from "./chat-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const PATH = "/api/admin/model-status";

let app: Hono;
let db: Database;

beforeEach(() => {
  ({ app, db } = createTestApp({ llm: new QuickLlm(), now: () => new Date("2026-01-31T12:00:00Z") }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function getStatus(query = "?days=7"): Promise<ModelStatus> {
  const response = await app.request(`${PATH}${query}`, { headers: adminHeaders() });
  expect(response.status).toBe(200);
  return (await response.json()) as ModelStatus;
}

function count(day: string, counts: Partial<Record<DailyMetric, number>>): void {
  const insert = db.$client.prepare("INSERT INTO daily_counts (day, metric, count) VALUES (?, ?, ?)");
  for (const [metric, value] of Object.entries(counts)) insert.run(day, metric, value);
}

/** Each bucket as its upper edge, how many answers it has, and the sum of their times. */
function times(day: string, measure: AnswerMeasure, buckets: [upToMs: number, count: number, totalMs: number][]): void {
  const insert = db.$client.prepare(
    "INSERT INTO answer_times (day, measure, up_to_ms, count, total_ms) VALUES (?, ?, ?, ?, ?)",
  );
  for (const bucket of buckets) insert.run(day, measure, ...bucket);
}

it("says how long answers take, as the upper edge of a bucket", async () => {
  // 20 answers: 18 up to 1 s, one up to 3 s, and one over 60 s. The 19th of them is the 95th of 100.
  times("2026-01-31", "first_token", [
    [1_000, 18, 9_000],
    [3_000, 1, 2_500],
    [0, 1, 86_000],
  ]);

  const { firstToken, complete } = await getStatus();

  expect(firstToken).toEqual({ count: 20, averageMs: 4_875, halfWithinMs: 1_000, mostWithinMs: 3_000 });
  expect(complete).toBeNull();
});

it("adds up the buckets of several days, and none from before the period", async () => {
  times("2026-01-24", "complete", [[60_000, 100, 5_000_000]]);
  times("2026-01-25", "complete", [[2_000, 1, 1_500]]);
  times("2026-01-31", "complete", [
    [2_000, 1, 1_500],
    [5_000, 1, 4_001],
  ]);

  const { complete, timedSince } = await getStatus();

  expect(complete).toEqual({ count: 3, averageMs: 2_334, halfWithinMs: 2_000, mostWithinMs: 5_000 });
  expect(timedSince).toBe("2026-01-24");
});

it("does not name a time when too many answers took over a minute", async () => {
  times("2026-01-31", "complete", [
    [8_000, 8, 48_000],
    [0, 2, 152_000],
  ]);

  expect((await getStatus()).complete).toEqual({
    count: 10,
    averageMs: 20_000,
    halfWithinMs: 8_000,
    mostWithinMs: null,
  });
});

it("adds up the failures by reason, with those from before as unknown", async () => {
  count("2026-01-24", { model_failure: 9, model_failure_other: 9 });
  count("2026-01-30", { model_failure: 2 });
  count("2026-01-31", { model_failure: 3, model_failure_timeout: 1, model_failure_unreachable: 2 });

  expect((await getStatus()).failures).toEqual({
    total: 5,
    timeout: 1,
    refused: 0,
    unreachable: 2,
    other: 0,
    unknown: 2,
  });
});

it("gives null for days before the first count, and for the average of a day without answers", async () => {
  count("2026-01-29", { model_failure: 2, model_failure_other: 2 });
  times("2026-01-30", "first_token", [[1_000, 3, 100]]);
  times("2026-01-30", "complete", [
    [1_000, 2, 1_000],
    [3_000, 1, 2_501],
  ]);

  expect(await getStatus()).toMatchObject({
    from: "2026-01-25",
    to: "2026-01-31",
    countedSince: "2026-01-29",
    timedSince: "2026-01-30",
    days: [
      { day: "2026-01-25", failures: null, averageCompleteMs: null },
      { day: "2026-01-26", failures: null, averageCompleteMs: null },
      { day: "2026-01-27", failures: null, averageCompleteMs: null },
      { day: "2026-01-28", failures: null, averageCompleteMs: null },
      { day: "2026-01-29", failures: 2, averageCompleteMs: null },
      { day: "2026-01-30", failures: 0, averageCompleteMs: 1_167 },
      { day: "2026-01-31", failures: 0, averageCompleteMs: null },
    ],
  });
});

it("knows nothing on a new installation, and has 30 days unless told otherwise", async () => {
  const status = await getStatus("");

  expect(status).toMatchObject({ countedSince: null, timedSince: null, firstToken: null, complete: null });
  expect(status).toMatchObject({ from: "2026-01-02", failures: { total: 0, unknown: 0 } });
  expect(status.days).toHaveLength(30);
  expect(status.days.every(({ failures }) => failures === null)).toBe(true);
});

it("shows the times of a real answer", async () => {
  await chat(app, "What do you sell?");

  const { firstToken, complete, days } = await getStatus();

  expect(firstToken).toMatchObject({ count: 1, halfWithinMs: 1_000, mostWithinMs: 1_000 });
  expect(complete).toMatchObject({ count: 1 });
  expect(days.at(-1)).toEqual({ day: "2026-01-31", failures: 0, averageCompleteMs: complete!.averageMs });
});

it("refuses another period", async () => {
  expect((await app.request(`${PATH}?days=31`, { headers: adminHeaders() })).status).toBe(400);
});

it("needs the Admin", async () => {
  expect((await app.request(PATH)).status).toBe(401);
});

it.each(["daily_counts", "answer_times"])("answers 500 without details when %s cannot be read", async (table) => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  db.$client.exec(`DROP TABLE ${table}`);

  const response = await app.request(PATH, { headers: adminHeaders() });

  expect(response.status).toBe(500);
  expect(await response.text()).not.toMatch(/sql|table|daily_counts|answer_times/i);
});
