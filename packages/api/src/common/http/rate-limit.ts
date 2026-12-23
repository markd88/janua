import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import { TooManyRequestsError } from "../error/app-error.js";

export interface RateLimitOptions {
  enabled: boolean;
  windowMs: number;
  max: number;
  trustProxy: boolean;
  maxBuckets: number;
}

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

/** Returns the whole key of the limit a request counts towards. The path is not added to it. */
export type RateLimitKeyResolver = (c: Context) => string | Promise<string>;

/** Limits each address separately on each path, unless `resolveKey` groups requests differently. */
export function createRateLimitMiddleware(
  options: RateLimitOptions,
  resolveKey?: RateLimitKeyResolver,
): MiddlewareHandler {
  const buckets = new Map<string, RateLimitBucket>();

  return async (c, next) => {
    if (!options.enabled || c.req.method === "OPTIONS") {
      await next();
      return;
    }

    const now = Date.now();
    if (options.maxBuckets > 0 && buckets.size >= options.maxBuckets) {
      evictExpiredBuckets(buckets, now);
      trimOldestBuckets(buckets, options.maxBuckets);
    }

    const key = resolveKey ? await resolveKey(c) : `${clientAddress(c, options.trustProxy)}:${c.req.path}`;
    const current = buckets.get(key);
    const bucket = current && current.resetAt > now ? current : { count: 0, resetAt: now + options.windowMs };

    if (bucket.count >= options.max) {
      buckets.set(key, bucket);
      c.header("X-RateLimit-Limit", String(options.max));
      c.header("X-RateLimit-Remaining", "0");
      c.header("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));
      throw new TooManyRequestsError("Too many requests. Please try again later.");
    }

    bucket.count += 1;
    buckets.set(key, bucket);

    c.header("X-RateLimit-Limit", String(options.max));
    c.header("X-RateLimit-Remaining", String(Math.max(options.max - bucket.count, 0)));
    c.header("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    await next();
  };
}

function evictExpiredBuckets(buckets: Map<string, RateLimitBucket>, now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
}

function trimOldestBuckets(buckets: Map<string, RateLimitBucket>, maxBuckets: number): void {
  while (buckets.size >= maxBuckets) {
    const oldestKey = buckets.keys().next().value as string | undefined;
    if (!oldestKey) return;
    buckets.delete(oldestKey);
  }
}

/**
 * The address a request came from, or `unknown` when there is none, as in tests that call the app without a server.
 * Behind a trusted proxy it is the last entry of X-Forwarded-For, the one the proxy added: a client can send the others.
 */
export function clientAddress(c: Context, trustProxy: boolean): string {
  const proxyAddress = trustProxy
    ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() || c.req.header("x-real-ip")?.trim()
    : undefined;
  return proxyAddress || connectionAddress(c) || "unknown";
}

function connectionAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    // getConnInfo throws when the request did not come through the Node.js server.
    return undefined;
  }
}
