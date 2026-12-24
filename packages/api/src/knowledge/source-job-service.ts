import { setImmediate as nextTurn } from "node:timers/promises";
import { CrawlError, type createCrawler, type CrawledPage } from "../clients/crawler/crawler-client.js";
import { logFailure } from "../common/error/log-failure.js";
import { chunkText } from "./chunk-text.js";
import { MAX_PASSAGES_IN_TOTAL, MAX_PASSAGES_PER_SOURCE, type PassageDraft } from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import type { RetrievalService } from "./retrieval-service.js";
import type { SourceDao } from "./source-dao.js";

const PROGRESS_INTERVAL_MS = 1_000;
const RECRAWL_FAILED_WARNING = "The last re-crawl failed: ";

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

/** Reads websites one at a time, in the order they were added, and turns their pages into passages. */
export function createSourceJobService({
  sourceDao,
  passageDao,
  retrievalService,
  crawler,
}: {
  sourceDao: SourceDao;
  passageDao: PassageDao;
  retrievalService: RetrievalService;
  crawler: Crawler;
}) {
  /** The IDs of the sources that wait for their turn. */
  const queue: string[] = [];
  /** The source that is being read. Not set any more while its passages are embedded. */
  let current: { id: string; abort: AbortController } | undefined;
  let isRunning = false;
  let isStopped = false;

  function isPending(id: string): boolean {
    return current?.id === id || queue.includes(id);
  }

  /** Never rejects. */
  async function run(): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    while (!isStopped && queue.length > 0) {
      const id = queue.shift()!;
      try {
        const isRead = await read(id);
        if (isRead && !isStopped) await retrievalService.embedSource(id);
      } catch (error) {
        // Not even the failure could be stored. The source is read again at the next start.
        logFailure("knowledge.crawl_failed", error, { sourceId: id });
      }
    }
    isRunning = false;
  }

  /** Whether the source has new passages. A failure is recorded in the source, unless the reading was aborted. */
  async function read(id: string): Promise<boolean> {
    const abort = new AbortController();
    current = { id, abort };
    const progress: Progress = { pagesFound: 0, pagesRead: 0 };
    try {
      await replacePassages(id, abort.signal, progress);
      return true;
    } catch (error) {
      if (!abort.signal.aborted) recordFailure(id, error, progress);
      return false;
    } finally {
      current = undefined;
    }
  }

  /** Keeps `progress` up to date, also when it fails. */
  async function replacePassages(id: string, signal: AbortSignal, progress: Progress): Promise<void> {
    const url = sourceDao.get(id)?.url;
    if (!url) throw new Error("The source to read has no address");
    sourceDao.setState(id, { status: "reading" });

    const writeProgress = createProgressWriter(id, signal, progress);
    let isCrawling = true;
    const { pages, pagesFound, ...result } = await crawler.crawl(url, {
      signal,
      // A page can still arrive after a crawl has ended at its time limit.
      onProgress: (found, read) => {
        if (isCrawling) writeProgress(found, read);
      },
    });
    isCrawling = false;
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
    const warnings = [...cutOffWarnings, ...result.warnings];

    // Nothing was awaited since the last check of the signal, so the source still exists.
    sourceDao.inTransaction(() => {
      const replacedCount = sourceDao.get(id)?.passageCount ?? 0;
      if (passageDao.countAll() - replacedCount + passages.length > MAX_PASSAGES_IN_TOTAL) {
        const limit = MAX_PASSAGES_IN_TOTAL.toLocaleString("en-US");
        throw new UnusablePagesError(
          `All sources together can hold at most ${limit} passages, and this website would pass that limit`,
        );
      }
      passageDao.replaceForSource(id, passages);
      sourceDao.update(id, { status: "ready", warnings, ...progress });
    });
  }

  /** Writes to the database at most once a second, however many pages are read. */
  function createProgressWriter(id: string, signal: AbortSignal, progress: Progress) {
    let writtenAt = -Infinity;
    return (pagesFound: number, pagesRead: number): void => {
      const now = performance.now();
      // The same goes for one that has failed or was aborted.
      if (signal.aborted || current?.abort.signal !== signal) return;
      Object.assign(progress, { pagesFound, pagesRead });
      if (now - writtenAt < PROGRESS_INTERVAL_MS) return;
      writtenAt = now;
      sourceDao.setState(id, progress);
    };
  }

  /** A source that has passages from an earlier reading stays in use. */
  function recordFailure(id: string, error: unknown, progress: Progress): void {
    logFailure("knowledge.crawl_failed", error, { sourceId: id });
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

  return {
    /** Whether the source is waiting for its turn or being read. */
    isPending,

    /** Marks the source as waiting and reads it when it is its turn. Does nothing if it is already pending. */
    enqueue(id: string): void {
      if (isPending(id)) return;
      sourceDao.setState(id, { status: "waiting", error: null, pagesFound: 0, pagesRead: 0 });
      queue.push(id);
      void run();
    },

    /** Call after deleting a source. */
    cancel(id: string): void {
      const position = queue.indexOf(id);
      if (position >= 0) queue.splice(position, 1);
      if (current?.id === id) current.abort.abort();
    },

    /** Ends the reading for good. What is unfinished stays so in the database, to be read at the next start. */
    stop(): void {
      isStopped = true;
      current?.abort.abort();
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
