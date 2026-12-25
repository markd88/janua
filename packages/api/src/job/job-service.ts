import { logFailure } from "../common/error/log-failure.js";
import type { JobDao } from "./job-dao.js";
import {
  JOB_KINDS,
  type Job,
  type JobClock,
  type JobHandler,
  type JobKind,
  type JobQueue,
  type JobResult,
} from "./job-types.js";

/** How long a kind does nothing after an error of the runner's own, such as a full disk. */
const PAUSE_AFTER_ERROR_MS = 10_000;

/** How long a job waits after its handler threw, if no attempt had failed before. Twice as long for each that had. */
const FIRST_WAIT_AFTER_THROW_MS = 10_000;
const MAX_WAIT_AFTER_THROW_MS = 10 * 60_000;

/** No timer is longer, in case the system's clock was set back. */
const MAX_TIMER_MS = 30 * 60_000;

const systemClock: JobClock = {
  now: () => Date.now(),
  setTimer(work, delayMs) {
    // A job that is not due yet does not keep the process alive.
    const timer = setTimeout(work, delayMs).unref();
    return () => clearTimeout(timer);
  },
};

interface Attempt {
  job: Job;
  controller: AbortController;
  /** Set once the attempt has ended, until the result is stored. */
  outcome?: JobResult | "threw";
  /** The job was queued again after the attempt began, so this one did not work on the newest state. */
  isOutdated: boolean;
  /** Those who waited for this attempt when it began. */
  waiters: Array<() => void>;
}

/** The loop of one kind. */
interface Runner {
  kind: JobKind;
  handler: JobHandler;
  /** From the moment it is woken until it finds nothing due. */
  isActive: boolean;
  /** Until its timer ends, nothing wakes the runner. */
  isPaused: boolean;
  running: Promise<void>;
  current?: Attempt;
  cancelTimer?: () => void;
  /** Those who wait for the next attempt of a job, by its key. */
  waiters: Map<string, Array<() => void>>;
}

export type JobService = ReturnType<typeof createJobService>;

/**
 * Runs the background work of all domains. Each kind of job has its own loop, which runs one job at a time and does not
 * wait for the other kinds.
 *
 * The jobs are in the database, and one leaves it only when its result is stored. So a job that is cut off by a crash
 * runs again at the next start.
 */
export function createJobService({ jobDao, clock = systemClock }: { jobDao: JobDao; clock?: JobClock }) {
  const runners = new Map<JobKind, Runner>();
  let isStarted = false;
  let isStopped = false;

  const isoTime = (ms: number) => new Date(ms).toISOString();

  function runnerOf(kind: JobKind): Runner {
    const runner = runners.get(kind);
    if (!runner) throw new Error(`No handler is registered for jobs of the kind ${kind}`);
    return runner;
  }

  /** The loop begins in a microtask. Transactions are synchronous, so one that is open now has ended by then. */
  function wake(runner: Runner): void {
    if (!isStarted || isStopped || runner.isActive || runner.isPaused) return;
    runner.cancelTimer?.();
    runner.cancelTimer = undefined;
    runner.isActive = true;
    runner.running = Promise.resolve().then(() => runDue(runner));
  }

  function sleep(runner: Runner, ms: number): void {
    runner.cancelTimer = clock.setTimer(
      () => {
        runner.isPaused = false;
        wake(runner);
      },
      Math.min(ms, MAX_TIMER_MS),
    );
  }

  /** Works until nothing is due. Never rejects. `isActive` ends in the same step as the last look at the table. */
  async function runDue(runner: Runner): Promise<void> {
    try {
      while (!isStopped) {
        // One whose result could not be stored comes first, and does not run again.
        runner.current ??= takeDue(runner);
        if (!runner.current) break;
        const attempt = runner.current;
        attempt.outcome ??= await run(runner, attempt);
        // The job was cancelled, or the server stops and the job starts over at the next start.
        if (!attempt.controller.signal.aborted) settle(runner, attempt, attempt.outcome);
        runner.current = undefined;
        tell(attempt.waiters);
      }
    } catch (error) {
      logFailure("job.interrupted", error, { kind: runner.kind, key: runner.current?.job.key });
      if (!isStopped) {
        runner.isPaused = true;
        sleep(runner, PAUSE_AFTER_ERROR_MS);
      }
    }
    runner.isActive = false;
  }

  /** The next job if it is due. Otherwise sets the timer for it. */
  function takeDue(runner: Runner): Attempt | undefined {
    const job = jobDao.next(runner.kind);
    if (!job) return undefined;
    const waitMs = Date.parse(job.runAt) - clock.now();
    if (waitMs > 0) {
      sleep(runner, waitMs);
      return undefined;
    }
    // Also when the time cannot be read: the attempt replaces it.
    return { job, controller: new AbortController(), isOutdated: false, waiters: takeWaiters(runner, job.key) };
  }

  /** Those who wait for the next attempt of the job. They are not in the list any more. */
  function takeWaiters({ waiters }: Runner, key: string): Array<() => void> {
    const taken = waiters.get(key) ?? [];
    waiters.delete(key);
    return taken;
  }

  function tell(waiters: Array<() => void>): void {
    for (const resolve of waiters) resolve();
  }

  async function run({ handler }: Runner, { job, controller }: Attempt): Promise<JobResult | "threw"> {
    try {
      return await handler.run(job, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) logFailure("job.interrupted", error, { kind: job.kind, key: job.key });
      return "threw";
    }
  }

  /** Ends or reschedules the job, and stores its result with that. Changes no job that is gone in the meantime. */
  function settle({ handler }: Runner, { job, isOutdated }: Attempt, outcome: JobResult | "threw"): void {
    const { kind, key, attempts } = job;
    jobDao.inTransaction(() => {
      const waitMs = isOutdated ? 0 : waitAfter(handler, attempts, outcome);
      const isOwed = waitMs !== undefined;
      if (isOwed) {
        // One that was queued again has all its attempts.
        const failed = isOutdated ? 0 : attempts + 1;
        jobDao.reschedule(kind, key, { attempts: failed, runAt: isoTime(clock.now() + waitMs) });
      } else {
        jobDao.delete(kind, key);
      }
      if (outcome !== "threw") outcome.store?.({ isOwed });
    });
  }

  /** Undefined when the job has ended. */
  function waitAfter(handler: JobHandler, attempts: number, outcome: JobResult | "threw"): number | undefined {
    // Nobody has been told a result, so the job stays, whatever its kind does after a failure that it expects.
    if (outcome === "threw") return Math.min(FIRST_WAIT_AFTER_THROW_MS * 2 ** attempts, MAX_WAIT_AFTER_THROW_MS);
    return outcome.mayRetry ? handler.retryWaitMs(attempts) : undefined;
  }

  function prepare({ kind, handler }: Runner): void {
    try {
      handler.prepare?.();
    } catch (error) {
      logFailure("job.interrupted", error, { kind });
    }
  }

  /** Resolves once no job of the kind is running or about to. Never rejects. */
  async function whenIdle(kind: JobKind): Promise<void> {
    const runner = runnerOf(kind);
    while (runner.isActive) await runner.running;
  }

  return {
    /** Call it before `start`. Throws if the kind has a handler already. */
    register(kind: JobKind, handler: JobHandler): void {
      if (runners.has(kind)) throw new Error(`Jobs of the kind ${kind} have a handler already`);
      runners.set(kind, {
        ...{ kind, handler, isActive: false, isPaused: false },
        ...{ running: Promise.resolve(), waiters: new Map() },
      });
    },

    /**
     * Queues a job that is due at once. One that is there already starts over, and one that is running runs once more.
     * Call it in the transaction that causes the work: the job starts after it, and not if it is rolled back.
     */
    enqueue(kind: JobKind, key: string): void {
      const runner = runnerOf(kind);
      jobDao.putDue(kind, key, isoTime(clock.now()));
      if (runner.current?.job.key === key) runner.current.isOutdated = true;
      wake(runner);
    },

    /** For `prepare`: adds only the jobs that are missing, in this order. */
    addMissing(kind: JobKind, keys: string[]): void {
      jobDao.addMissing(kind, keys, isoTime(clock.now()));
    },

    /** Whether the job waits or is running. */
    has(kind: JobKind, key: string): boolean {
      return jobDao.has(kind, key);
    },

    /** How much is owed of every kind, also of one without a handler. */
    getQueue(): JobQueue {
      const jobs = jobDao.list();
      const now = clock.now();
      return {
        kinds: JOB_KINDS.map((kind) => {
          const current = runners.get(kind)?.current;
          // A cancelled one is over. If its key was queued again since, that job waits.
          const running = current?.controller.signal.aborted ? undefined : current?.job.key;
          const others = jobs.filter((job) => job.kind === kind && job.key !== running);
          const waits = others.map(({ createdAt }) => Math.max(0, now - Date.parse(createdAt)));
          return {
            kind,
            isRunning: running !== undefined,
            waiting: others.filter(({ attempts }) => attempts === 0).length,
            retrying: others.filter(({ attempts }) => attempts > 0).length,
            oldestWaitMs: waits.length > 0 ? waits.reduce((a, b) => Math.max(a, b)) : null,
          };
        }),
      };
    },

    /** Call it in the transaction that deletes what the job is about. Aborts the job if it is running. */
    cancel(kind: JobKind, key: string): void {
      const runner = runnerOf(kind);
      const { current } = runner;
      jobDao.delete(kind, key);
      tell(takeWaiters(runner, key));
      if (current?.job.key !== key) return;
      current.controller.abort();
      tell(current.waiters);
    },

    /**
     * Resolves once the next attempt of the job that starts from now on has ended and is stored, or the job is
     * cancelled, or the service stops. Call it after `enqueue`: for a job that is not queued, it waits until one is.
     */
    waitForAttempt(kind: JobKind, key: string): Promise<void> {
      const { waiters } = runnerOf(kind);
      if (isStopped) return Promise.resolve();
      return new Promise((resolve) => waiters.set(key, [...(waiters.get(key) ?? []), resolve]));
    },

    /** Nothing of the kind is owed any more. Aborts the job that is running, as `cancel` does. */
    clear(kind: JobKind): void {
      const { current, waiters } = runnerOf(kind);
      jobDao.deleteAll(kind);
      tell([...waiters.values()].flat());
      waiters.clear();
      if (!current) return;
      current.controller.abort();
      tell(current.waiters);
    },

    /** Call once the server is ready. Never throws: the server can do without background work until its next start. */
    start(): void {
      for (const runner of runners.values()) prepare(runner);
      isStarted = true;
      for (const runner of runners.values()) wake(runner);
    },

    whenIdle,

    /** Starts no new job, and resolves once those that must not be cut off have ended. The rest waits for the next start. */
    async stop(): Promise<void> {
      isStopped = true;
      const waitFor: JobKind[] = [];
      for (const { kind, handler, current, cancelTimer, waiters } of runners.values()) {
        cancelTimer?.();
        tell([...(current?.waiters ?? []), ...[...waiters.values()].flat()]);
        waiters.clear();
        if (handler.onStop === "abort") current?.controller.abort();
        else waitFor.push(kind);
      }
      await Promise.all(waitFor.map(whenIdle));
    },
  };
}
