import { setImmediate as nextTurn } from "node:timers/promises";
import {
  CrawlError,
  type createCrawler,
  type CrawledPage,
  type CrawlResult,
} from "../clients/crawler/crawler-client.js";
import { logFailure } from "../common/error/log-failure.js";
import type { JobService } from "../job/job-service.js";
import type { JobKind, JobResult } from "../job/job-types.js";
import { chunkText } from "./chunk-text.js";
import {
  MAX_PASSAGES_IN_TOTAL,
  MAX_PASSAGES_PER_SOURCE,
  type ContentSource,
  type PassageDraft,
} from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import { RECRAWL_FAILED_WARNING } from "./read-failure-util.js";
import type { RetrievalService } from "./retrieval-service.js";
import type { SourceDao } from "./source-dao.js";

const KIND = "source_read" satisfies JobKind;

const PROGRESS_INTERVAL_MS = 1_000;

/** What a source is before its turn. */
const WAITING = { status: "waiting", error: null, pagesFound: 0, pagesRead: 0 } as const;

/** The numbers of a source that say how far its reading has come. */
interface Progress {
  pagesFound: number;
  pagesRead: number;
}

export type Crawler = ReturnType<typeof createCrawler>;

/** The pages were read but cannot be used. The message is written for the merchant. */
class UnusablePagesError extends Error {
  override name = "UnusablePagesError";
}

/** What reading a website has given, ready to be stored. */
interface Reading {
  passages: PassageDraft[];
  warnings: string[];
}

/**
 * Reads the websites in the queue, one at a time, in the order they were added, and turns their pages into passages.
 * The key of a job is the ID of the source.
 */
export function createSourceJobService({
  sourceDao,
  passageDao,
  retrievalService,
  jobService,
  crawler,
}: {
  sourceDao: SourceDao;
  passageDao: PassageDao;
  retrievalService: RetrievalService;
  jobService: JobService;
  crawler: Crawler;
}) {
  /** Reads the source once. A failure is a result too: it is recorded in the source, and only the merchant tries again. */
  async function read(id: string, signal: AbortSignal): Promise<JobResult> {
    // Outside of the `try`: a source that cannot be loaded cannot be given a failure either.
    const source = sourceDao.get(id);
    // Deleted by a program that knows nothing of the queue.
    if (!source) return { mayRetry: false };

    const progress: Progress = { pagesFound: 0, pagesRead: 0 };
    try {
      const reading = await readPassages(source, signal, progress);
      return { mayRetry: false, store: () => storeReading(id, reading, progress) };
    } catch (error) {
      // An aborted reading has no result, and nothing went wrong.
      if (signal.aborted) return { mayRetry: false };
      logFailure("knowledge.crawl_failed", error, { sourceId: id });
      return { mayRetry: false, store: () => recordFailure(id, error, progress) };
    }
  }

  /** Keeps `progress` up to date, also when it fails. */
  async function readPassages({ id, url }: ContentSource, signal: AbortSignal, progress: Progress): Promise<Reading> {
    if (!url) throw new Error("The source to read has no address");
    sourceDao.setState(id, { status: "reading" });

    const { pages, pagesFound, ...result } = await crawl(id, url, signal, progress);
    signal.throwIfAborted();
    Object.assign(progress, { pagesFound, pagesRead: pages.length });
    const { passages, isCutOff } = await passagesOf(pages, signal);
    if (passages.length === 0) {
      throw new UnusablePagesError(
        "No readable text was found on this website. Pages that only show their content after running JavaScript cannot be read.",
      );
    }
    const limit = MAX_PASSAGES_PER_SOURCE.toLocaleString("en-US");
    const cutOffWarnings = isCutOff ? [`Only the first ${limit} passages of this website are used`] : [];
    return { passages, warnings: [...cutOffWarnings, ...result.warnings] };
  }

  async function crawl(id: string, url: string, signal: AbortSignal, progress: Progress): Promise<CrawlResult> {
    const writeProgress = createProgressWriter(id, progress);
    let isCrawling = true;
    try {
      return await crawler.crawl(url, {
        signal,
        // A page can still arrive after a crawl has ended at its time limit, has failed or was aborted.
        onProgress: (found, read) => {
          if (isCrawling && !signal.aborted) writeProgress(found, read);
        },
      });
    } finally {
      isCrawling = false;
    }
  }

  /**
   * Gives the source its new passages. If that fails, nothing of it is stored but the failure. An error must not leave
   * here while the failure can be stored: the job would never end, and no other website would be read.
   */
  function storeReading(id: string, reading: Reading, progress: Progress): void {
    try {
      sourceDao.inTransaction(() => replacePassages(id, reading, progress));
    } catch (error) {
      logFailure("knowledge.crawl_failed", error, { sourceId: id });
      recordFailure(id, error, progress);
    }
  }

  function replacePassages(id: string, { passages, warnings }: Reading, progress: Progress): void {
    const replacedCount = sourceDao.get(id)?.passageCount ?? 0;
    if (passageDao.countAll() - replacedCount + passages.length > MAX_PASSAGES_IN_TOTAL) {
      const limit = MAX_PASSAGES_IN_TOTAL.toLocaleString("en-US");
      throw new UnusablePagesError(
        `All sources together can hold at most ${limit} passages, and this website would pass that limit`,
      );
    }
    passageDao.replaceForSource(id, passages);
    sourceDao.update(id, { status: "ready", error: null, warnings, ...progress });
    // Last, because it also changes what is in memory, which a rollback does not undo.
    retrievalService.requestSource(id);
  }

  /**
   * Writes to the database at most once a second, however many pages are read. Never throws: the reading does not need
   * these numbers, and gives the final ones itself.
   */
  function createProgressWriter(id: string, progress: Progress) {
    let writtenAt = -Infinity;
    return (pagesFound: number, pagesRead: number): void => {
      const now = performance.now();
      Object.assign(progress, { pagesFound, pagesRead });
      if (now - writtenAt < PROGRESS_INTERVAL_MS) return;
      writtenAt = now;
      try {
        sourceDao.setState(id, progress);
      } catch (error) {
        logFailure("knowledge.progress_failed", error, { sourceId: id });
      }
    };
  }

  /** A source that has passages from an earlier reading stays in use. */
  function recordFailure(id: string, error: unknown, progress: Progress): void {
    const source = sourceDao.get(id);
    if (!source) return;
    const reason = describeFailure(error);
    if (source.passageCount === 0) {
      sourceDao.setState(id, { status: "failed", error: reason, ...progress });
      return;
    }
    const warnings = source.warnings.filter((warning) => !warning.startsWith(RECRAWL_FAILED_WARNING));
    // The progress of the failed reading has replaced the numbers of the one that is still in use.
    const pageCount = passageDao.countPages(id);
    sourceDao.setState(id, {
      status: "ready",
      warnings: [...warnings, `${RECRAWL_FAILED_WARNING}${reason}`],
      pagesFound: pageCount,
      pagesRead: pageCount,
    });
  }

  /**
   * Makes the queue and the sources agree: what the last run of the server did not finish is read from the beginning.
   * An unfinished source has no job when it comes from a version without the table of jobs.
   */
  function prepare(): void {
    sourceDao.inTransaction(() => {
      const ids = sourceDao.listUnfinishedIds();
      for (const id of ids) sourceDao.setState(id, WAITING);
      jobService.addMissing(KIND, ids);
    });
  }

  jobService.register(KIND, {
    run: ({ key }, signal) => read(key, signal),
    retryWaitMs: () => undefined,
    onStop: "abort",
    prepare,
  });

  return {
    /** Whether the source is waiting for its turn or being read. */
    isPending(id: string): boolean {
      return jobService.has(KIND, id);
    },

    /** Marks the source as waiting and queues it. Call it in a transaction, and not for a source that is pending. */
    enqueue(id: string): void {
      sourceDao.setState(id, WAITING);
      jobService.enqueue(KIND, id);
    },

    /** Call it in the transaction that deletes the source. */
    cancel(id: string): void {
      jobService.cancel(KIND, id);
    },
  };
}

/** The passages of all pages, each text once, up to the limit of a source. */
async function passagesOf(
  pages: CrawledPage[],
  signal: AbortSignal,
): Promise<{ passages: PassageDraft[]; isCutOff: boolean }> {
  const passages = new Map<string, PassageDraft>();
  for (const { url, title, sections } of pages) {
    for (const passage of chunkText({ pageTitle: title, pageUrl: url, sections })) {
      const key = JSON.stringify([passage.heading, passage.content]);
      if (passages.has(key)) continue;
      if (passages.size >= MAX_PASSAGES_PER_SOURCE) return { passages: [...passages.values()], isCutOff: true };
      passages.set(key, passage);
    }
    // Lets the server answer other requests between two pages.
    await nextTurn();
    signal.throwIfAborted();
  }
  return { passages: [...passages.values()], isCutOff: false };
}

/** The text of an unexpected error is not for the merchant, and can hold a secret. */
function describeFailure(error: unknown): string {
  if (error instanceof CrawlError || error instanceof UnusablePagesError) return error.message;
  return "Something went wrong in Janua while reading the website";
}
