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

export type RateLimitKeyResolver = (c: Context) => string | Promise<string>;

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

    const resolvedKey = resolveKey ? await resolveKey(c) : clientKey(c, options.trustProxy);
    const key = `${resolvedKey}:${c.req.path}`;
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

/** The visitor's address behind a trusted proxy. Without one, every client shares a key. */
export function clientKey(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwardedFor = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    return forwardedFor || c.req.header("x-real-ip") || "trusted-proxy";
  }
  return "direct";
}
