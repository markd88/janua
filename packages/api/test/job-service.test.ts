import { setImmediate as nextTurn } from "node:timers/promises";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { closeDatabase, openDatabase } from "../src/db/database.js";
import { createJobDao } from "../src/job/job-dao.js";
import { createJobService } from "../src/job/job-service.js";
import type { Job, JobHandler, JobResult } from "../src/job/job-types.js";
import { createFakeJobClock } from "./fake-job-clock.js";

const SECOND = 1_000;

afterEach(() => {
  vi.restoreAllMocks();
});

const muteErrorLog = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

function setUp(db = openDatabase(":memory:")) {
  const time = createFakeJobClock();
  const jobService = createJobService({ jobDao: createJobDao(db), clock: time.clock });
  onTestFinished(() => void jobService.stop());
  const rows = () =>
    db.$client.prepare("SELECT kind, key, attempts FROM jobs ORDER BY rowid").all() as Array<Partial<Job>>;
  return { db, time, jobService, rows };
}

/** A handler whose attempts end when the test says so. They are in the order they started. */
function holdJobs(overrides: Partial<JobHandler> = {}) {
  const runs: Array<{ job: Job; signal: AbortSignal } & PromiseWithResolvers<JobResult>> = [];
  const handler: JobHandler = {
    run(job, signal) {
      const run = { job, signal, ...Promise.withResolvers<JobResult>() };
      runs.push(run);
      return run.promise;
    },
    retryWaitMs: (attempts) => [10 * SECOND, 60 * SECOND][attempts],
    onStop: "wait",
    ...overrides,
  };
  return { runs, handler, keys: () => runs.map(({ job }) => job.key) };
}

describe("JobService", () => {
  it("starts a job only after the transaction that queued it, and not when that is rolled back", async () => {
    const { db, jobService, rows } = setUp();
    const { handler, keys } = holdJobs();
    jobService.register("lead_delivery", handler);
    jobService.start();

    expect(() =>
      db.transaction(() => {
        jobService.enqueue("lead_delivery", "rolled back");
        throw new Error("No");
      }),
    ).toThrow("No");
    db.transaction(() => {
      jobService.enqueue("lead_delivery", "kept");
      expect(keys()).toEqual([]);
    });
    await nextTurn();

    expect(keys()).toEqual(["kept"]);
    expect(rows()).toEqual([{ kind: "lead_delivery", key: "kept", attempts: 0 }]);
  });

  it("runs one job of a kind at a time, the one due first, and does not let one kind wait for another", async () => {
    const { jobService, rows } = setUp();
    const leads = holdJobs();
    const sources = holdJobs();
    jobService.register("lead_delivery", leads.handler);
    jobService.register("source_read", sources.handler);
    jobService.start();
    jobService.enqueue("source_read", "website");
    for (const key of ["a", "b"]) jobService.enqueue("lead_delivery", key);
    await nextTurn();
    expect([sources.keys(), leads.keys()]).toEqual([["website"], ["a"]]);

    leads.runs[0].resolve({ mayRetry: false });
    await nextTurn();
    leads.runs[1].resolve({ mayRetry: false });
    await jobService.whenIdle("lead_delivery");

    expect(leads.keys()).toEqual(["a", "b"]);
    expect(rows()).toEqual([{ kind: "source_read", key: "website", attempts: 0 }]);
  });

  it("tries again after the waits of the kind, and tells the handler when it was the last attempt", async () => {
    const { time, jobService, rows } = setUp();
    const owed: boolean[] = [];
    const { runs, handler } = holdJobs({
      run: async (job) => {
        runs.push({ job } as (typeof runs)[number]);
        return { mayRetry: true, store: ({ isOwed }) => owed.push(isOwed) };
      },
    });
    jobService.register("embedding", handler);
    jobService.start();
    jobService.enqueue("embedding", "faqs");
    await jobService.whenIdle("embedding");
    expect(rows()).toEqual([{ kind: "embedding", key: "faqs", attempts: 1 }]);

    await time.advance(10 * SECOND - 1);
    expect(runs).toHaveLength(1);
    await time.advance(1);
    expect(runs).toHaveLength(2);
    await time.advance(60 * SECOND);

    expect(runs.map(({ job }) => job.attempts)).toEqual([0, 1, 2]);
    expect(owed).toEqual([true, true, false]);
    expect(rows()).toEqual([]);
    expect(time.timerCount()).toBe(0);
  });

  it("runs a job once more that is queued again while it runs, with all its attempts", async () => {
    const { time, jobService, rows } = setUp();
    const { runs, handler } = holdJobs();
    jobService.register("lead_delivery", handler);
    jobService.start();
    jobService.enqueue("lead_delivery", "a");
    await nextTurn();
    runs[0].resolve({ mayRetry: true });
    await time.advance(10 * SECOND);
    expect(runs[1].job.attempts).toBe(1);

    jobService.enqueue("lead_delivery", "a");
    const store = vi.fn();
    runs[1].resolve({ mayRetry: false, store });
    await nextTurn();

    expect(store).toHaveBeenCalledExactlyOnceWith({ isOwed: true });
    expect(runs[2].job).toMatchObject({ key: "a", attempts: 0 });
    runs[2].resolve({ mayRetry: false });
    await jobService.whenIdle("lead_delivery");
    expect(runs).toHaveLength(3);
    expect(rows()).toEqual([]);
  });

  it("counts a job as waiting that is queued again after it was cancelled while it ran", async () => {
    const { time, jobService } = setUp();
    const { handler, keys } = holdJobs();
    jobService.register("lead_delivery", handler);
    jobService.start();
    jobService.enqueue("lead_delivery", "a");
    await nextTurn();
    expect(keys()).toEqual(["a"]);

    jobService.cancel("lead_delivery", "a");
    jobService.enqueue("lead_delivery", "a");
    await time.advance(3 * SECOND);

    expect(jobService.getQueue().kinds[0]).toEqual({
      ...{ kind: "lead_delivery", isRunning: false },
      ...{ waiting: 1, retrying: 0, oldestWaitMs: 3 * SECOND },
    });
  });

  it("remembers since when a job is owed that is queued again", async () => {
    const { db, time, jobService } = setUp();
    jobService.register("lead_delivery", holdJobs().handler);
    const times = () => db.$client.prepare("SELECT created_at, run_at FROM jobs").get();
    jobService.enqueue("lead_delivery", "a");
    const createdAt = new Date(time.clock.now()).toISOString();
    expect(times()).toEqual({ created_at: createdAt, run_at: createdAt });

    await time.advance(5 * SECOND);
    jobService.enqueue("lead_delivery", "a");

    expect(times()).toEqual({ created_at: createdAt, run_at: new Date(time.clock.now()).toISOString() });
  });

  it("looks again after 30 minutes when the next job is due hours later", async () => {
    const { db, time, jobService, rows } = setUp();
    const { runs, handler } = holdJobs({ retryWaitMs: () => 5 * 3_600 * SECOND });
    jobService.register("lead_delivery", handler);
    jobService.start();
    jobService.enqueue("lead_delivery", "a");
    await nextTurn();
    runs[0].resolve({ mayRetry: true });
    await jobService.whenIdle("lead_delivery");
    expect(rows()).toMatchObject([{ key: "a", attempts: 1 }]);
    // As if the system's clock had been set back since: the job is due, but the timer does not know.
    db.$client.prepare("UPDATE jobs SET run_at = ?").run(new Date(time.clock.now()).toISOString());

    await time.advance(1_800 * SECOND - 1);
    expect(runs).toHaveLength(1);
    await time.advance(1);

    expect(runs).toHaveLength(2);
  });

  it("stores the result and the end of the job together, and keeps the result while that fails", async () => {
    const errorLog = muteErrorLog();
    const { time, jobService, rows } = setUp();
    const { runs, handler } = holdJobs();
    jobService.register("lead_delivery", handler);
    jobService.start();
    for (const key of ["a", "b"]) jobService.enqueue("lead_delivery", key);
    await nextTurn();
    const store = vi.fn().mockImplementationOnce(() => {
      throw new Error("secret: disk full");
    });

    runs[0].resolve({ mayRetry: false, store });
    await jobService.whenIdle("lead_delivery");
    // The deletion of the job was rolled back, and nothing wakes the kind before its pause is over.
    expect(rows().map(({ key }) => key)).toEqual(["a", "b"]);
    jobService.enqueue("lead_delivery", "c");
    await time.advance(10 * SECOND - 1);
    expect(store).toHaveBeenCalledTimes(1);
    await time.advance(1);

    expect(store).toHaveBeenCalledTimes(2);
    expect(runs.map(({ job }) => job.key)).toEqual(["a", "b"]);
    expect(rows().map(({ key }) => key)).toEqual(["b", "c"]);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({
      event: "job.interrupted",
      kind: "lead_delivery",
      key: "a",
    });
    expect(errorLog.mock.calls.join()).not.toContain("secret");
  });

  it("keeps a job whose handler throws, waits longer each time, and goes on with the others", async () => {
    const errorLog = muteErrorLog();
    const { time, jobService, rows } = setUp();
    const startedAt: number[] = [];
    const done: string[] = [];
    const begin = time.clock.now();
    jobService.register("source_read", {
      async run({ key }) {
        if (key === "good") done.push(key);
        else {
          startedAt.push((time.clock.now() - begin) / SECOND);
          throw new Error("A bug");
        }
        return { mayRetry: false };
      },
      // Also for a kind that never tries again: the merchant has not been told anything.
      retryWaitMs: () => undefined,
      onStop: "abort",
    });
    jobService.start();
    for (const key of ["bad", "good"]) jobService.enqueue("source_read", key);
    await jobService.whenIdle("source_read");
    expect(done).toEqual(["good"]);

    await time.advance(3_000 * SECOND);

    expect(startedAt).toEqual([0, 10, 30, 70, 150, 310, 630, 1_230, 1_830, 2_430]);
    expect(rows()).toMatchObject([{ key: "bad" }]);
    expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({ event: "job.interrupted", key: "bad" });
  });

  it("drops the result of a job that is cancelled while it runs", async () => {
    const errorLog = muteErrorLog();
    const { jobService, rows } = setUp();
    const { runs, handler, keys } = holdJobs();
    jobService.register("source_read", handler);
    jobService.start();
    for (const key of ["a", "b", "c"]) jobService.enqueue("source_read", key);
    await nextTurn();

    jobService.cancel("source_read", "a");
    jobService.cancel("source_read", "b");
    expect(runs[0].signal.aborted).toBe(true);
    expect(jobService.has("source_read", "a")).toBe(false);
    runs[0].reject(new Error("aborted"));
    await nextTurn();

    expect(keys()).toEqual(["a", "c"]);
    expect(rows().map(({ key }) => key)).toEqual(["c"]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("clear aborts the job that is running, and drops its result", async () => {
    const { jobService, rows } = setUp();
    const { runs, handler, keys } = holdJobs();
    jobService.register("lead_delivery", handler);
    jobService.start();
    for (const key of ["a", "b"]) jobService.enqueue("lead_delivery", key);
    const running = jobService.waitForAttempt("lead_delivery", "a");
    await nextTurn();
    const waiting = jobService.waitForAttempt("lead_delivery", "b");

    jobService.clear("lead_delivery");
    expect(runs[0].signal.aborted).toBe(true);
    // Neither has to wait for the attempt that is cut off.
    await Promise.all([running, waiting]);
    const store = vi.fn();
    runs[0].resolve({ mayRetry: true, store });
    await jobService.whenIdle("lead_delivery");

    expect(store).not.toHaveBeenCalled();
    expect(keys()).toEqual(["a"]);
    expect(rows()).toEqual([]);
  });

  it("tells when the next attempt has ended, and does not count one that was already running", async () => {
    const { jobService } = setUp();
    const { runs, handler } = holdJobs();
    jobService.register("embedding", handler);
    jobService.start();
    jobService.enqueue("embedding", "a");
    await nextTurn();
    jobService.enqueue("embedding", "a");
    let isTold = false;
    const told = jobService.waitForAttempt("embedding", "a").then(() => (isTold = true));

    runs[0].resolve({ mayRetry: false });
    await nextTurn();
    expect(isTold).toBe(false);
    runs[1].resolve({ mayRetry: true });
    await told;

    jobService.enqueue("embedding", "b");
    const cancelled = jobService.waitForAttempt("embedding", "b");
    jobService.cancel("embedding", "b");
    await cancelled;
    const stopped = jobService.waitForAttempt("embedding", "a");
    void jobService.stop();
    await stopped;
  });

  it("waits for the running job or aborts it when it stops, and starts nothing more", async () => {
    const { time, jobService, rows } = setUp();
    const leads = holdJobs();
    const sources = holdJobs({ onStop: "abort" });
    jobService.register("lead_delivery", leads.handler);
    jobService.register("source_read", sources.handler);
    jobService.start();
    for (const key of ["a", "b"]) jobService.enqueue("lead_delivery", key);
    jobService.enqueue("source_read", "website");
    await nextTurn();
    let isStopped = false;

    const stopped = jobService.stop().then(() => (isStopped = true));
    expect(sources.runs[0].signal.aborted).toBe(true);
    expect(leads.runs[0].signal.aborted).toBe(false);
    await nextTurn();
    expect(isStopped).toBe(false);
    leads.runs[0].resolve({ mayRetry: false });
    await stopped;
    const store = vi.fn();
    sources.runs[0].resolve({ mayRetry: false, store });
    jobService.enqueue("lead_delivery", "c");
    await time.advance(3_600 * SECOND);

    expect(store).not.toHaveBeenCalled();
    expect(leads.keys()).toEqual(["a"]);
    expect(rows().map(({ key }) => key)).toEqual(["b", "website", "c"]);
  });

  it("goes on after a restart with what was owed, at the time it was due", async () => {
    const before = setUp();
    const first = holdJobs();
    before.jobService.register("lead_delivery", first.handler);
    before.jobService.start();
    before.jobService.enqueue("lead_delivery", "a");
    await nextTurn();
    first.runs[0].resolve({ mayRetry: true });
    await before.jobService.stop();

    const after = setUp(before.db);
    const second = holdJobs({ prepare: () => after.jobService.addMissing("lead_delivery", ["a", "b"]) });
    after.jobService.register("lead_delivery", second.handler);
    after.jobService.start();
    await nextTurn();
    expect(second.keys()).toEqual(["b"]);
    second.runs[0].resolve({ mayRetry: false });
    await after.time.advance(10 * SECOND);

    expect(second.runs[1].job).toMatchObject({ key: "a", attempts: 1 });
  });

  it("does not throw at the start when the database fails, and stops without waiting for it", async () => {
    const errorLog = muteErrorLog();
    const { db, jobService } = setUp();
    const prepare = () => jobService.clear("lead_delivery");
    jobService.register("lead_delivery", holdJobs({ prepare }).handler);
    closeDatabase(db);

    expect(() => jobService.start()).not.toThrow();
    await jobService.whenIdle("lead_delivery");
    await jobService.stop();

    expect(errorLog.mock.calls.join()).toContain("job.interrupted");
  });
});
