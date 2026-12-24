import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  createSafeFetch,
  PrivateAddressError,
  UnreadableResponseError,
  UnsafeAddressError,
  type SafeFetchResponse,
} from "../../common/net/safe-fetch.js";
import { withTimeLimit } from "../../common/time/time-limit.js";
import { htmlToText } from "./html-to-text.js";
import { isAtOrUnder, normalizeUrl, type CrawlScope } from "./normalize-url.js";
import { parseRobots, type RobotsRules } from "./robots.js";
import { parseSitemap } from "./sitemap.js";

const MAX_DEPTH = 4;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 10_000;
const CRAWL_TIMEOUT_MS = 5 * 60_000;
const MAX_CONCURRENT_REQUESTS = 2;
const REQUEST_INTERVAL_MS = 250;
const MIN_PAGE_CHARACTERS = 200;
const MAX_SITEMAPS = 50;

/** Links to files that are not pages. They are not even asked for. */
const FILE_LINK =
  /\.(pdf|docx?|xlsx?|pptx?|csv|zip|gz|rar|7z|dmg|exe|apk|jpe?g|png|gif|webp|avif|svg|ico|mp[34]|m4[av]|mov|avi|webm|wav|css|js|json|xml|rss|ics|woff2?)$/i;

export type CrawledPage = { url: string; title: string; sections: Array<{ heading: string; text: string }> };

export type CrawlResult = {
  pages: CrawledPage[];
  /** How many pages the crawl set out to read. Those that are not in `pages` have a warning. */
  pagesFound: number;
  warnings: string[];
};

export interface CrawlHooks {
  signal: AbortSignal;
  /** `read` also counts the pages that turned out to be of no use. */
  onProgress(found: number, read: number): void;
}

/** The start page could not be read. The message is written for the merchant. */
export class CrawlError extends Error {
  override name = "CrawlError";
}

interface CrawlerOptions {
  maxPages: number;
  allowPrivateNetwork: boolean;
  userAgent: string;
}

type Fetch = (url: string, signal: AbortSignal) => Promise<SafeFetchResponse>;

/** How the crawler introduces itself, with the version of this package. */
export function crawlerUserAgent(): string {
  const file = new URL("../../../package.json", import.meta.url);
  const { version } = JSON.parse(readFileSync(file, "utf8")) as { version: string };
  return `JanuaBot/${version} (+https://github.com/markd88/janua)`;
}

/** Reads the pages of a website: those in its sitemap.xml, or else those that links from the start page lead to. */
export function createCrawler(options: CrawlerOptions) {
  return {
    /**
     * Rejects with a `CrawlError` if the start page cannot be read, and with the reason of `signal` once that is
     * aborted. Any other page that cannot be read becomes a warning. After 5 minutes it returns what it has.
     */
    async crawl(startUrl: string, hooks: CrawlHooks): Promise<CrawlResult> {
      const start = normalizeUrl(startUrl);
      if (!start)
        throw new CrawlError("The address must start with http:// or https://, without a username or password");

      const run = createRun(start, options, hooks);
      try {
        await withTimeLimit(CRAWL_TIMEOUT_MS, run.readSite, hooks.signal);
      } catch (error) {
        hooks.signal.throwIfAborted();
        if (!isTimeout(error)) throw error;
        run.addWarning("The time limit of 5 minutes was reached");
      }
      return run.result();
    },
  };
}

/** The state of one crawl. */
function createRun(start: URL, { maxPages, allowPrivateNetwork, userAgent }: CrawlerOptions, hooks: CrawlHooks) {
  const fetchPolitely = createPoliteFetch(createSafeFetch({ allowPrivateNetwork }), userAgent);
  const scope: CrawlScope = { host: start.host, path: start.pathname };
  /** In the order in which they were found, with gaps for pages that could not be used. */
  const pages: CrawledPage[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const disallowed = new Set<string>();
  let isAllowed: RobotsRules = () => true;
  let isLimitReached = false;
  let queued = 0;
  /** Pages that another address had already led to. */
  let duplicates = 0;
  let read = 0;

  function reportProgress(): void {
    hooks.onProgress(queued - duplicates, read);
  }

  async function readSite(signal: AbortSignal): Promise<void> {
    const response = await readStartPage(signal);
    const landed = normalizeUrl(response.url)!;
    seen.add(start.href).add(landed.href);
    queued = 1;
    reportProgress();
    let links = addPage(landed, 0, response.body);
    read = 1;

    const listed = await readSitemaps(new URL("/sitemap.xml", landed), signal);
    if (listed.length > 0) {
      await readPages(enqueue(listed), signal);
      return;
    }
    // One level after the other, so that every page is reached on the shortest way.
    for (let depth = 1; depth <= MAX_DEPTH && links.length > 0; depth += 1) {
      links = await readPages(enqueue(links), signal);
    }
    reportProgress();
  }

  async function readStartPage(signal: AbortSignal): Promise<SafeFetchResponse> {
    const fail = (reason: string) => new CrawlError(`${start.href} could not be read: ${reason}`);
    try {
      isAllowed = await readRobots(start, signal);
      if (!isAllowed(start)) throw fail("the site's robots.txt does not allow it");
      const response = await fetchPolitely(start.href, signal);

      const landed = new URL(response.url);
      // People leave out the www, or add it. Any other host is a different site, for the merchant to decide about.
      if (withoutWww(landed.host) === withoutWww(start.host)) scope.host = landed.host;
      if (!isAtOrUnder(landed, scope)) throw fail(`it leads to ${landed.href}. Add that address instead`);
      if (landed.origin !== start.origin) isAllowed = await readRobots(landed, signal);
      if (!isAllowed(landed)) throw fail("the site's robots.txt does not allow it");

      const problem = problemOf(response);
      if (problem) throw fail(problem);
      return response;
    } catch (error) {
      signal.throwIfAborted();
      throw error instanceof CrawlError ? error : fail(describeFailure(error));
    }
  }

  /** A missing robots.txt allows everything. One that the server fails to send allows nothing, as RFC 9309 asks. */
  async function readRobots(site: URL, signal: AbortSignal): Promise<RobotsRules> {
    const { status, body } = await fetchPolitely(new URL("/robots.txt", site).href, signal);
    if (status >= 500) {
      throw new CrawlError(`${start.href} could not be read: the site's robots.txt answered with HTTP ${status}`);
    }
    return parseRobots(isSuccess(status) ? body : "", userAgent.split("/", 1)[0]!);
  }

  /** The pages of this source that the sitemap lists, also when it is an index of sitemaps. */
  async function readSitemaps(root: URL, signal: AbortSignal): Promise<URL[]> {
    const listed = new Map<string, URL>();
    const sitemaps = new Map([[root.href, root]]);
    // A map also goes through what is added on the way.
    for (const url of sitemaps.values()) {
      if (!isAllowed(url) || listed.size > maxPages) continue;
      let xml = "";
      try {
        const response = await fetchPolitely(url.href, signal);
        if (isSuccess(response.status)) xml = response.body;
        else if (url !== root) skip(url, `it answered with HTTP ${response.status}`);
      } catch (error) {
        signal.throwIfAborted();
        // Without the first one the crawl follows links. Without another one, pages are missing.
        if (url !== root) skip(url, describeFailure(error));
      }

      const found = parseSitemap(xml);
      for (const page of found.pages) {
        const pageUrl = normalizeUrl(page);
        if (pageUrl && isAtOrUnder(pageUrl, scope)) listed.set(pageUrl.href, pageUrl);
      }
      for (const sitemap of found.sitemaps) {
        const sitemapUrl = normalizeUrl(sitemap);
        if (sitemapUrl?.host !== scope.host || sitemaps.has(sitemapUrl.href)) continue;
        if (sitemaps.size >= MAX_SITEMAPS) {
          addWarning(`Only the first ${MAX_SITEMAPS} sitemaps were read`);
          break;
        }
        sitemaps.set(sitemapUrl.href, sitemapUrl);
      }
    }
    return [...listed.values()];
  }

  /** Those of `urls` to read next: pages of this source that are new, up to the page limit. */
  function enqueue(urls: URL[]): Array<{ url: URL; position: number }> {
    const targets: Array<{ url: URL; position: number }> = [];
    for (const url of urls) {
      if (seen.has(url.href) || !isAtOrUnder(url, scope) || FILE_LINK.test(url.pathname)) continue;
      if (!isAllowed(url)) {
        disallowed.add(url.href);
        continue;
      }
      if (queued >= maxPages) {
        isLimitReached = true;
        break;
      }
      seen.add(url.href);
      targets.push({ url, position: queued });
      queued += 1;
    }
    reportProgress();
    return targets;
  }

  /** Reads the pages and returns the links on them, in the order of the pages. */
  async function readPages(targets: Array<{ url: URL; position: number }>, signal: AbortSignal): Promise<URL[]> {
    const links: URL[][] = targets.map(() => []);
    const pending = targets.entries();
    const readPending = async () => {
      for (const [index, { url, position }] of pending) {
        links[index] = await readPage(url, position, signal);
        read += 1;
        reportProgress();
      }
    };
    await Promise.all(Array.from({ length: MAX_CONCURRENT_REQUESTS }, readPending));
    return links.flat();
  }

  async function readPage(url: URL, position: number, signal: AbortSignal): Promise<URL[]> {
    try {
      const response = await fetchPolitely(url.href, signal);
      const landed = normalizeUrl(response.url)!;
      if (landed.href !== url.href) {
        if (seen.has(landed.href)) {
          duplicates += 1;
          read -= 1;
          return [];
        }
        seen.add(landed.href);
        if (!isAtOrUnder(landed, scope)) return skip(url, "it leads outside this source");
        if (!isAllowed(landed)) {
          disallowed.add(landed.href);
          return [];
        }
      }
      const problem = problemOf(response);
      return problem ? skip(url, problem) : addPage(landed, position, response.body);
    } catch (error) {
      signal.throwIfAborted();
      return skip(url, describeFailure(error));
    }
  }

  /** Keeps the page if it has enough text, and returns its links. */
  function addPage(url: URL, position: number, html: string): URL[] {
    const { title, sections, links, baseHref } = htmlToText(html);
    const characters = sections.reduce((sum, { heading, text }) => sum + heading.length + text.length, 0);
    if (characters < MIN_PAGE_CHARACTERS) {
      addWarning(
        `${url.href} is nearly empty: it has fewer than ${MIN_PAGE_CHARACTERS} characters of text without JavaScript`,
      );
    } else {
      pages[position] = { url: url.href, title, sections };
    }
    const base = normalizeUrl(baseHref ?? "", url.href) ?? url;
    return links.flatMap((link) => normalizeUrl(link, base.href) ?? []);
  }

  function addWarning(warning: string): void {
    if (!warnings.includes(warning)) warnings.push(warning);
  }

  function skip(url: URL, reason: string): URL[] {
    addWarning(`${url.href} was skipped: ${reason}`);
    return [];
  }

  function result(): CrawlResult {
    const summary = [...warnings];
    if (isLimitReached) summary.unshift(`The page limit of ${maxPages} was reached`);
    if (disallowed.size > 0) {
      const count = disallowed.size === 1 ? "1 page was" : `${disallowed.size} pages were`;
      summary.push(`${count} skipped because the site's robots.txt does not allow reading them`);
    }
    // Leaves out the gaps.
    return { pages: pages.filter(() => true), pagesFound: queued - duplicates, warnings: summary };
  }

  return { readSite, addWarning, result };
}

/** Leaves time between the starts of two requests, and gives each a time limit. */
function createPoliteFetch(safeFetch: ReturnType<typeof createSafeFetch>, userAgent: string): Fetch {
  let nextStart = 0;
  return async (url, signal) => {
    const now = performance.now();
    const start = Math.max(now, nextStart);
    nextStart = start + REQUEST_INTERVAL_MS;
    if (start > now) await delay(start - now, undefined, { signal });
    return withTimeLimit(
      PAGE_TIMEOUT_MS,
      (limited) => safeFetch(url, { signal: limited, maxBytes: MAX_PAGE_BYTES, headers: { "User-Agent": userAgent } }),
      signal,
    );
  };
}

function problemOf({ status, contentType }: SafeFetchResponse): string | undefined {
  if (!isSuccess(status)) return `it answered with HTTP ${status}`;
  const isHtml = contentType.split(";", 1)[0]!.trim().toLowerCase() === "text/html";
  return isHtml ? undefined : "it is not a web page";
}

/** Says what went wrong in fixed words, because the text of an error from Node says little to a merchant. */
function describeFailure(error: unknown): string {
  if (error instanceof PrivateAddressError) return `${error.message} (JANUA_CRAWL_ALLOW_PRIVATE_NETWORK allows that)`;
  if (error instanceof UnsafeAddressError || error instanceof UnreadableResponseError) return error.message;
  if (isTimeout(error)) return `it took longer than ${PAGE_TIMEOUT_MS / 1000} seconds to answer`;

  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "there is no site with that name";
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO/.test(code)) return "its HTTPS certificate is not valid";
  if (code.startsWith("E")) return "the site did not answer";
  return "its content could not be read";
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function withoutWww(host: string): string {
  return host.replace(/^www\./, "");
}
