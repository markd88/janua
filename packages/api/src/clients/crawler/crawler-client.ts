import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { logFailure } from "../../common/error/log-failure.js";
import {
  createSafeFetch,
  PrivateAddressError,
  UnreadableResponseError,
  UnsafeAddressError,
  type SafeFetchResponse,
} from "../../common/net/safe-fetch.js";
import { isTimeout, withTimeLimit } from "../../common/time/time-limit.js";
import { htmlToText, type PageText } from "./html-to-text.js";
import { MarkupError, MarkupTimeoutError } from "./markup-util.js";
import { isAtOrUnder, normalizeUrl, type CrawlScope } from "./normalize-url.js";
import { parseRobots, type RobotsRules } from "./robots.js";
import { parseSitemap, type Sitemap } from "./sitemap.js";
import { createWorkBudget } from "./work-budget.js";

const MAX_DEPTH = 4;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 10_000;
/** After this long, a crawl returns what it has. */
export const CRAWL_TIMEOUT_MS = 5 * 60_000;
const MAX_CONCURRENT_REQUESTS = 2;
const DEFAULT_REQUEST_INTERVAL_MS = 250;
const MIN_PAGE_CHARACTERS = 200;
/** Of all pages together. The server holds all of it in memory, while a source uses at most 2.4 million characters. */
const MAX_TEXT_CHARACTERS = 20_000_000;
/** What a section counts on top of its characters, because very many short ones need more memory than their text. */
const CHARACTERS_PER_SECTION = 100;
const MAX_SITEMAPS = 50;
const MAX_SITEMAP_ENTRIES_PER_PAGE = 10;
const MAX_LINKS_PER_PAGE = 2_000;
/** Pages that robots.txt excludes are remembered up to here, to count each once. */
const MAX_COUNTED_DISALLOWED = 1_000;
/** For all links of one page, or all entries of one sitemap. */
const MAX_LINK_WORK_MS = 250;

/** Codes that say something a merchant can use. */
const NO_SITE_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL"]);
const NO_ANSWER_CODES = new Set([
  ...["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "ETIMEDOUT", "EPIPE", "EPROTO"],
  ...["EHOSTUNREACH", "EHOSTDOWN", "ENETUNREACH", "ENETDOWN", "EADDRNOTAVAIL", "EACCES", "EPERM"],
]);
const CERTIFICATE_CODES = new Set([
  ...["ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "CERT_REVOKED", "CERT_REJECTED"],
  ...["CERT_UNTRUSTED", "CERT_SIGNATURE_FAILURE", "CERT_CHAIN_TOO_LONG", "DEPTH_ZERO_SELF_SIGNED_CERT"],
  ...["SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"],
  ...["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "INVALID_CA", "INVALID_PURPOSE", "PATH_LENGTH_EXCEEDED", "HOSTNAME_MISMATCH"],
]);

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

export interface CrawlerOptions {
  maxPages: number;
  allowPrivateNetwork: boolean;
  userAgent: string;
  /** The least time between the starts of two requests: 250 ms unless a test sets it. */
  requestIntervalMs?: number;
  /** How much text a crawl keeps: 20 million characters unless a test sets it. */
  maxTextCharacters?: number;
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
     * aborted. Nothing else that a website does makes it reject: any other page that cannot be read becomes a warning.
     * After 5 minutes it returns what it has.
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
function createRun(start: URL, options: CrawlerOptions, hooks: CrawlHooks) {
  const { maxPages, userAgent, maxTextCharacters = MAX_TEXT_CHARACTERS } = options;
  const fetchPolitely = createPoliteFetch(options);
  const scope: CrawlScope = { host: start.host, path: start.pathname };
  /** In the order in which they were found, with gaps for pages that could not be used. */
  const pages: CrawledPage[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const disallowed = new Set<string>();
  let isAllowed: RobotsRules = () => true;
  let isLimitReached = false;
  let textCharacters = 0;
  /** The crawl has as much text as it keeps, so it reads no more pages. */
  let isFull = false;
  let queued = 0;
  /** Pages that another address had already led to. */
  let duplicates = 0;
  let read = 0;

  function reportProgress(): void {
    hooks.onProgress(queued - duplicates, read);
  }

  async function readSite(signal: AbortSignal): Promise<void> {
    const { landed, page } = await readStartPage(signal);
    read = 1;
    reportProgress();

    const listed = await readSitemaps(new URL("/sitemap.xml", landed), signal);
    if (listed.length > 0) {
      await readPages(enqueue(listed), false, signal);
      return;
    }
    // One level after the other, so that every page is reached on the shortest way.
    let links = followLinks(landed, page);
    for (let depth = 1; depth <= MAX_DEPTH && links.length > 0 && !isFull; depth += 1) {
      links = await readPages(enqueue(links), depth < MAX_DEPTH, signal);
    }
  }

  async function readStartPage(signal: AbortSignal): Promise<{ landed: URL; page: PageText }> {
    const fail = (reason?: string) => new CrawlError(`${start.href} could not be read${reason ? `: ${reason}` : ""}`);
    try {
      isAllowed = await readRobots(start, signal);
      if (!isAllowed(start)) throw fail("the site's robots.txt does not allow it");
      const response = await fetchPolitely(start.href, signal);

      const landed = landedAt(response);
      // People leave out the www, or add it. Any other host is a different site, for the merchant to decide about.
      if (withoutWww(landed.host) === withoutWww(start.host)) scope.host = landed.host;
      if (!isAtOrUnder(landed, scope)) throw fail(`it leads to ${landed.href}. Add that address instead`);
      if (landed.origin !== start.origin) isAllowed = await readRobots(landed, signal);
      if (!isAllowed(landed)) throw fail("the site's robots.txt does not allow it");

      const problem = problemOf(response);
      if (problem) throw fail(problem);

      seen.add(start.href).add(landed.href);
      queued = 1;
      reportProgress();
      return { landed, page: addPage(landed, 0, response.body) };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CrawlError) throw error;
      if (error instanceof MarkupTimeoutError) throw fail("it took too long to read");
      throw fail(describeFailure(error));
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

  /** The new pages of this source that the sitemap lists, also when it is an index of sitemaps. */
  async function readSitemaps(root: URL, signal: AbortSignal): Promise<URL[]> {
    const maxEntries = MAX_SITEMAP_ENTRIES_PER_PAGE * maxPages;
    const listed = new Map<string, URL>();
    const sitemaps = new Map([[root.href, root]]);
    let entriesLeft = maxEntries;
    // A map also goes through what is added on the way. One page more than the limit shows that the limit was reached.
    for (const url of sitemaps.values()) {
      if (entriesLeft === 0 || listed.size > maxPages) break;
      if (!isAllowed(url)) continue;
      const sitemap = await readSitemap(url, url === root, signal);
      if (!sitemap) continue;

      entriesLeft -= sitemap.pages.length + sitemap.sitemaps.length;
      const pages = findNewPages(sitemap.pages, undefined);
      for (const page of pages.found) listed.set(page.href, page);
      let isComplete = pages.isComplete;

      const budget = createWorkBudget(MAX_LINK_WORK_MS);
      for (const child of sitemap.sitemaps) {
        if (budget.isSpent()) {
          isComplete = false;
          break;
        }
        const childUrl = normalizeUrl(child);
        if (childUrl?.host !== scope.host || sitemaps.has(childUrl.href)) continue;
        if (sitemaps.size >= MAX_SITEMAPS) {
          addWarning(`Only the first ${MAX_SITEMAPS} sitemaps were read`);
          break;
        }
        sitemaps.set(childUrl.href, childUrl);
      }

      if (!isComplete) {
        addWarning(`Not all entries of ${url.href} were looked at, because that took too long`);
      }
      if (sitemap.pages.length + sitemap.sitemaps.length > 0 && entriesLeft === 0 && listed.size <= maxPages) {
        addWarning(`Only the first ${maxEntries} entries of the site's sitemaps were read`);
      }
    }
    return [...listed.values()];

    async function readSitemap(url: URL, isRoot: boolean, signal: AbortSignal): Promise<Sitemap | undefined> {
      try {
        const response = await fetchPolitely(url.href, signal);
        const sitemap = isSuccess(response.status) ? parseSitemap(response.body, entriesLeft) : undefined;
        // Most sites without a sitemap answer with an error or a page. One that an index lists should be there.
        if (sitemap || isRoot) return sitemap;
      } catch (error) {
        signal.throwIfAborted();
        // For the log. The warning is the same for every reason.
        describeFailure(error);
      }
      addWarning(`A sitemap could not be read: ${url.href}`);
      return undefined;
    }
  }

  /**
   * Those of `addresses` that are pages of this source, may be read and have not been found before. Stops one after the
   * page limit, and when it has worked on them for too long: a website decides how many there are, and with its
   * robots.txt how long each takes.
   */
  function findNewPages(addresses: string[], base: string | undefined): { found: URL[]; isComplete: boolean } {
    const found = new Map<string, URL>();
    const budget = createWorkBudget(MAX_LINK_WORK_MS);
    for (const address of addresses) {
      if (found.size > maxPages) break;
      if (budget.isSpent()) return { found: [...found.values()], isComplete: false };

      const url = normalizeUrl(address, base);
      if (!url || seen.has(url.href) || found.has(url.href) || disallowed.has(url.href)) continue;
      if (!isAtOrUnder(url, scope) || FILE_LINK.test(url.pathname)) continue;
      if (isAllowed(url)) found.set(url.href, url);
      else addDisallowed(url);
    }
    return { found: [...found.values()], isComplete: true };
  }

  /** Takes new pages as the next to read, up to the page limit. */
  function enqueue(urls: URL[]): Target[] {
    const targets: Target[] = [];
    for (const url of urls) {
      if (seen.has(url.href)) continue;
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

  /** Reads the pages and, if asked to, returns the new pages that they link to, in the order of the pages. */
  async function readPages(targets: Target[], isFollowing: boolean, signal: AbortSignal): Promise<URL[]> {
    const links: URL[][] = targets.map(() => []);
    const pending = targets.entries();
    let hasFailed = false;
    const readPending = async () => {
      for (const [index, target] of pending) {
        if (hasFailed || isFull) return;
        try {
          links[index] = await readPage(target, isFollowing, signal);
        } catch (error) {
          hasFailed = true;
          throw error;
        }
        read += 1;
        reportProgress();
      }
    };
    await Promise.all(Array.from({ length: MAX_CONCURRENT_REQUESTS }, readPending));
    return links.flat();
  }

  async function readPage({ url, position }: Target, isFollowing: boolean, signal: AbortSignal): Promise<URL[]> {
    let landed: URL;
    let page: PageText;
    try {
      const response = await fetchPolitely(url.href, signal);
      landed = landedAt(response);
      if (landed.href !== url.href) {
        if (seen.has(landed.href)) {
          duplicates += 1;
          read -= 1;
          return [];
        }
        seen.add(landed.href);
        if (!isAtOrUnder(landed, scope)) return skip(url, "it leads outside this source");
        if (!isAllowed(landed)) {
          addDisallowed(landed);
          return [];
        }
      }
      const problem = problemOf(response);
      if (problem) return skip(url, problem);
      page = addPage(landed, position, response.body);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof MarkupTimeoutError) {
        addWarning(`A page took too long to read and was skipped: ${url.href}`);
        return [];
      }
      return skip(url, describeFailure(error) ?? "it could not be read");
    }
    return isFollowing ? followLinks(landed, page) : [];
  }

  /** Keeps the page if it has enough text, or the part of it for which there is room. */
  function addPage(url: URL, position: number, html: string): PageText {
    const page = htmlToText(html);
    const { title, sections } = page;
    const characters = sections.reduce((sum, { heading, text }) => sum + heading.length + text.length, 0);
    if (characters < MIN_PAGE_CHARACTERS) {
      addWarning(
        `${url.href} is nearly empty: it has fewer than ${MIN_PAGE_CHARACTERS} characters of text without JavaScript`,
      );
    } else {
      const kept = takeWhatFits(sections);
      if (kept.length > 0) pages[position] = { url: url.href, title, sections: kept };
    }
    return page;
  }

  /** The first sections, up to the one that would pass the limit for the text of all pages. */
  function takeWhatFits(sections: PageText["sections"]): PageText["sections"] {
    if (isFull) return [];
    const end = sections.findIndex(({ heading, text }) => {
      const characters = heading.length + text.length + CHARACTERS_PER_SECTION;
      if (textCharacters + characters > maxTextCharacters) return true;
      textCharacters += characters;
      return false;
    });
    if (end === -1) return sections;
    isFull = true;
    addWarning("The website has more text than Janua reads, so the rest was left out");
    return sections.slice(0, end);
  }

  /** The new pages that a page links to. */
  function followLinks(url: URL, { links, baseHref }: PageText): URL[] {
    if (links.length > MAX_LINKS_PER_PAGE) {
      addWarning(`Only the first ${MAX_LINKS_PER_PAGE} links of ${url.href} were looked at`);
    }
    const base = normalizeUrl(baseHref ?? "", url.href) ?? url;
    const { found, isComplete } = findNewPages(links.slice(0, MAX_LINKS_PER_PAGE), base.href);
    if (!isComplete) addWarning(`Not all links of ${url.href} were looked at, because that took too long`);
    return found;
  }

  function addDisallowed(url: URL): void {
    if (disallowed.size < MAX_COUNTED_DISALLOWED) disallowed.add(url.href);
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
      const orMore = disallowed.size === MAX_COUNTED_DISALLOWED ? " or more" : "";
      const count = disallowed.size === 1 ? "1 page was" : `${disallowed.size}${orMore} pages were`;
      summary.push(`${count} skipped because the site's robots.txt does not allow reading them`);
    }
    // Leaves out the gaps.
    return { pages: pages.filter(() => true), pagesFound: queued - duplicates, warnings: summary };
  }

  return { readSite, addWarning, result };
}

interface Target {
  url: URL;
  /** Its place among the pages found. */
  position: number;
}

/** Leaves time between the starts of two requests, those after a redirect included, and gives each page a time limit. */
function createPoliteFetch(options: CrawlerOptions): Fetch {
  const { allowPrivateNetwork, userAgent, requestIntervalMs = DEFAULT_REQUEST_INTERVAL_MS } = options;
  const safeFetch = createSafeFetch({ allowPrivateNetwork });
  let nextStart = 0;

  async function waitForTurn(signal: AbortSignal): Promise<void> {
    const now = performance.now();
    const start = Math.max(now, nextStart);
    nextStart = start + requestIntervalMs;
    if (start > now) await delay(start - now, undefined, { signal });
  }

  return (url, signal) =>
    withTimeLimit(
      PAGE_TIMEOUT_MS,
      (limited) =>
        safeFetch(url, {
          signal: limited,
          maxBytes: MAX_PAGE_BYTES,
          headers: { "User-Agent": userAgent },
          beforeRequest: () => waitForTurn(limited),
        }),
      signal,
    );
}

/** The address that answered. A redirect can lead to one that is too long to work with. */
function landedAt(response: SafeFetchResponse): URL {
  const landed = normalizeUrl(response.url);
  if (!landed) throw new UnreadableResponseError("it leads to an address that is too long");
  return landed;
}

function problemOf({ status, contentType }: SafeFetchResponse): string | undefined {
  if (!isSuccess(status)) return `it answered with HTTP ${status}`;
  const isHtml = contentType.split(";", 1)[0]!.trim().toLowerCase() === "text/html";
  return isHtml ? undefined : "it is not a web page";
}

/**
 * Says what went wrong in fixed words, because the text of an error from Node says little to a merchant. Undefined for
 * an error that has no words here, which goes to the log instead: it can be a bug, or a failure nobody thought of.
 */
function describeFailure(error: unknown): string | undefined {
  if (error instanceof PrivateAddressError) return `${error.message} (JANUA_CRAWL_ALLOW_PRIVATE_NETWORK allows that)`;
  if (error instanceof UnsafeAddressError || error instanceof UnreadableResponseError) return error.message;
  if (error instanceof MarkupError) return "its content could not be read";
  if (isTimeout(error)) return `it took longer than ${PAGE_TIMEOUT_MS / 1000} seconds to answer`;

  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  // The lookup has a code of its own for some names that cannot exist, such as one that is too long.
  const isLookup = error instanceof Error && "syscall" in error && error.syscall === "getaddrinfo";
  if (isLookup || NO_SITE_CODES.has(code)) return "there is no site with that name";
  if (CERTIFICATE_CODES.has(code)) return "its HTTPS certificate is not valid";
  // The second is a failure to agree on the encryption, from OpenSSL.
  if (NO_ANSWER_CODES.has(code) || code.startsWith("ERR_SSL_")) return "the site did not answer";
  // From Node's HTTP parser.
  if (code.startsWith("HPE_")) return "it did not answer with valid HTTP";
  logFailure("crawler.read_failed", error);
  return undefined;
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function withoutWww(host: string): string {
  return host.replace(/^www\./, "");
}
