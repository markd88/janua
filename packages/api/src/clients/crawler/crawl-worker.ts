import { parentPort, workerData } from "node:worker_threads";
import { CrawlError, createCrawler, type CrawlerOptions, type CrawlResult } from "./crawler-client.js";
import { dropOtherVariables } from "./thread-environment.js";

/** Started by `threaded-crawler.ts`, in a thread of its own for each crawl. */
export interface CrawlWorkerData {
  startUrl: string;
  options: CrawlerOptions;
}

export type CrawlWorkerMessage =
  | { type: "progress"; found: number; read: number }
  | { type: "result"; result: CrawlResult }
  /** The start page could not be read. The message is for the merchant. */
  | { type: "failed"; message: string };

dropOtherVariables();

const { startUrl, options } = workerData as CrawlWorkerData;
const send = (message: CrawlWorkerMessage) => parentPort!.postMessage(message);

try {
  const result = await createCrawler(options).crawl(startUrl, {
    // Never aborted: whoever started this thread ends it instead.
    signal: new AbortController().signal,
    onProgress: (found, read) => send({ type: "progress", found, read }),
  });
  send({ type: "result", result });
} catch (error) {
  // Anything else ends the thread, and reaches whoever started it as the `error` event.
  if (!(error instanceof CrawlError)) throw error;
  send({ type: "failed", message: error.message });
}
