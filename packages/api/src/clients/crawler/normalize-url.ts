const TRACKING_PARAMETER = /^(utm_.*|gclid|fbclid)$/i;

/** What a crawl may read: one host, and in it one path and everything under it. */
export interface CrawlScope {
  /** With the port, unless it is the usual one. */
  host: string;
  path: string;
}

/**
 * The address without its fragment and tracking parameters, so that one page has one address. Undefined for anything
 * that is not a plain http or https address.
 */
export function normalizeUrl(url: string, base?: string): URL | undefined {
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
  return parsed;
}

export function isAtOrUnder(url: URL, scope: CrawlScope): boolean {
  const path = scope.path.replace(/\/$/, "");
  return url.host === scope.host && (url.pathname === path || url.pathname.startsWith(`${path}/`));
}
