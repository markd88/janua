import { z } from "zod";

/** In the order in which the API lists them. */
export const JOB_KINDS = ["lead_delivery", "source_read", "embedding"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** Work that is owed. */
export interface Job {
  kind: JobKind;
  /** What the job is about, such as the ID of a lead. Unique within the kind. */
  key: string;
  /** How many attempts have failed. */
  attempts: number;
  /** ISO time. Not before this. */
  runAt: string;
  createdAt: string;
}

export interface JobResult {
  /** Whether the same work may succeed later. When, and whether at all, is up to `retryWaitMs`. */
  mayRetry: boolean;
  /**
   * Writes the result to the job's subject, in the transaction that ends or reschedules the job. `isOwed` says whether
   * the job stays. May be called again if that transaction fails.
   */
  store?(settled: { isOwed: boolean }): void;
}

export interface JobHandler {
  /**
   * One attempt. Turns every failure it expects into a result. Once `signal` is aborted, what it returns or throws is
   * ignored, and it must not write anything.
   */
  run(job: Job, signal: AbortSignal): Promise<JobResult>;
  /**
   * How long to wait after a failed attempt, given how many had failed before it. Undefined: that was the last one.
   * Not asked after an attempt that threw: the job stays, and the runner chooses the wait. But that attempt counts as
   * failed as well, so it uses up one of a kind that has a limit.
   */
  retryWaitMs(attempts: number): number | undefined;
  /** What stopping the server does to a running job. An aborted one starts from the beginning at the next start. */
  onStop: "wait" | "abort";
  /** Called at the start, before the first job. Makes the queue and the domain agree. */
  prepare?(): void;
}

export interface JobClock {
  /** Milliseconds since 1970. */
  now(): number;
  /** Calls `work` once, after `delayMs`. Returns a function that cancels it. */
  setTimer(work: () => void, delayMs: number): () => void;
}

export const jobQueueSchema = z
  .object({
    kinds: z
      .array(
        z.object({
          kind: z.enum(JOB_KINDS),
          isRunning: z.boolean().meta({
            description: "Whether a job of this kind is running, or its result is not stored yet. At most one is.",
          }),
          waiting: z
            .int()
            .min(0)
            .meta({ description: "How many jobs have no failed attempt, without the running one." }),
          retrying: z.int().min(0).meta({
            description: "How many jobs are tried again after at least one failed attempt, without the running one.",
          }),
          oldestWaitMs: z.int().min(0).nullable().meta({
            description:
              "For how many milliseconds the oldest of the waiting and retrying jobs has been owed. Null if there is none.",
          }),
        }),
      )
      .meta({ description: "Every kind, always in the same order." }),
  })
  .meta({ id: "JobQueue" });

export type JobQueue = z.infer<typeof jobQueueSchema>;
