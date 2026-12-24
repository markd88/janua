import type { CrawledPage, CrawlHooks, CrawlResult } from "../src/clients/crawler/crawler-client.js";

interface FakeCrawl {
  url: string;
  signal: AbortSignal;
  progress: CrawlHooks["onProgress"];
  finish(pages: CrawledPage[], result?: Partial<CrawlResult>): void;
  fail(error: Error): void;
}

/** A crawler whose crawls go on until the test finishes or fails them, or they are aborted. */
export class FakeCrawler {
  readonly crawls: FakeCrawl[] = [];

  crawl(url: string, { signal, onProgress }: CrawlHooks): Promise<CrawlResult> {
    const { promise, resolve, reject } = Promise.withResolvers<CrawlResult>();
    signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    this.crawls.push({
      url,
      signal,
      progress: onProgress,
      finish: (pages, result) => resolve({ pages, pagesFound: pages.length, warnings: [], ...result }),
      fail: reject,
    });
    return promise;
  }
}

/** A page with one section for each text. */
export function fakePage(path: string, ...texts: string[]): CrawledPage {
  return {
    url: `https://spa.example${path}`,
    title: `Page ${path}`,
    sections: texts.map((text) => ({ heading: "", text })),
  };
}
