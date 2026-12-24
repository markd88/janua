import { hasOverlongHost } from "../../common/net/host-length.js";

/** Longer addresses are ignored: a page could name thousands, each made long by its base address. */
const MAX_URL_CHARACTERS = 2_000;
const TRACKING_PARAMETER = /^(utm_.*|gclid|fbclid)$/i;

/** What a crawl may read: one host, and in it one path and everything under it. */
export interface CrawlScope {
  /** With the port, unless it is the usual one. */
  host: string;
  path: string;
}

/**
 * The address without its fragment and tracking parameters, so that one page has one address. Undefined for anything
 * that is not a plain http or https address, is longer than 2,000 characters or has
 * a host longer than 253.
 */
export function normalizeUrl(url: string, base?: string): URL | undefined {
  if (url.length > MAX_URL_CHARACTERS || (base && base.length > MAX_URL_CHARACTERS)) return undefined;
  if (hasOverlongHost(url) || (base && hasOverlongHost(base))) return undefined;
  if (!URL.canParse(url, base)) return undefined;
  const parsed = new URL(url, base);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;

  parsed.hash = "";
  // Not with searchParams, which would write the parameters that stay in a different way.
  parsed.search = parsed.search
    .slice(1)
    .split("&")
    .filter((parameter) => !TRACKING_PARAMETER.test(parameter.split("=", 1)[0]!))
    .join("&");
  return parsed.href.length > MAX_URL_CHARACTERS ? undefined : parsed;
}

export function isAtOrUnder(url: URL, scope: CrawlScope): boolean {
  const path = scope.path.replace(/\/$/, "");
  return url.host === scope.host && (url.pathname === path || url.pathname.startsWith(`${path}/`));
}
