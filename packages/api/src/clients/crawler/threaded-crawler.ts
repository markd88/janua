import { Worker } from "node:worker_threads";
import { isTimeout, withTimeLimit } from "../../common/time/time-limit.js";
import type { CrawlWorkerData, CrawlWorkerMessage } from "./crawl-worker.js";
import {
  CRAWL_TIMEOUT_MS,
  CrawlError,
  type CrawlerOptions,
  type CrawlHooks,
  type CrawlResult,
} from "./crawler-client.js";

/** The same line in every environment: what loads the TypeScript files of the server does it for its threads too. */
const CRAWL_WORKER = new URL("./crawl-worker.js", import.meta.url);

/** The crawl ends by itself after `CRAWL_TIMEOUT_MS`. A thread that says nothing for this much longer is stuck. */
const EXTRA_TIME_MS = 30_000;
const MAX_MEMORY_MB = 512;

/**
 * The environment variables that the thread gets: those that Node.js itself reads again in each thread, for its options
 * and for HTTPS certificates. The thread works on what strangers send, so it gets no other, such as an API key.
 */
const THREAD_VARIABLES = ["NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA", "NODE_TLS_REJECT_UNAUTHORIZED"];

/** Like `createCrawler`, but each crawl has a thread of its own, so that parsing does not hold up the server. */
export function createThreadedCrawler(
  options: CrawlerOptions,
  thread: { entry?: URL; timeLimitMs?: number } = {},
): { crawl(startUrl: string, hooks: CrawlHooks): Promise<CrawlResult> } {
  const { entry = CRAWL_WORKER, timeLimitMs = CRAWL_TIMEOUT_MS + EXTRA_TIME_MS } = thread;
  return {
    async crawl(startUrl, { signal, onProgress }) {
      try {
        // Rejects as soon as the signal is aborted, without waiting for the thread.
        return await withTimeLimit(
          timeLimitMs,
          (limited) => runThread(entry, { startUrl, options }, { signal: limited, onProgress }),
          signal,
        );
      } catch (error) {
        signal.throwIfAborted();
        if (isTimeout(error)) throw new CrawlError("The website took too long to read, so Janua stopped");
        if (isOutOfMemory(error)) throw new CrawlError("The website is too large to read");
        throw error;
      }
    },
  };
}

/** Runs one crawl in a new thread, and ends the thread whatever happens. */
async function runThread(entry: URL, workerData: CrawlWorkerData, hooks: CrawlHooks): Promise<CrawlResult> {
  const worker = new Worker(entry, {
    workerData,
    env: threadEnvironment(),
    resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY_MB },
  });
  try {
    return await resultOf(worker, hooks);
  } finally {
    // Also ends a loop that never returns.
    void worker.terminate();
  }
}

function resultOf(worker: Worker, { signal, onProgress }: CrawlHooks): Promise<CrawlResult> {
  return new Promise((resolve, reject) => {
    // What the thread sent before its end can still arrive after the crawl has settled.
    let isSettled = false;
    const fail = (reason: unknown) => {
      isSettled = true;
      reject(reason);
    };

    worker.on("message", (message: CrawlWorkerMessage) => {
      if (isSettled) return;
      // An error that leaves a listener would end the whole server, also one of `onProgress`.
      try {
        if (message.type === "progress") {
          onProgress(message.found, message.read);
        } else if (message.type === "result") {
          isSettled = true;
          resolve(message.result);
        } else {
          fail(new CrawlError(message.message));
        }
      } catch (error) {
        fail(error);
      }
    });
    // These stay until the thread has ended: an `error` event without a listener would end the server too.
    worker.on("messageerror", fail);
    worker.on("error", fail);
    worker.on("exit", () => fail(new Error("The thread ended without a result")));
    // The time limit of the crawl keeps the process alive meanwhile. A thread that is slow to end must not.
    worker.unref();
    signal.addEventListener("abort", () => fail(signal.reason), { once: true });
  });
}

function threadEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => THREAD_VARIABLES.includes(name)));
}

function isOutOfMemory(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY";
}
