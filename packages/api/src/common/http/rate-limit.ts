import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import { TooManyRequestsError } from "../error/app-error.js";
import { networkClient } from "./network-address.js";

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

export interface RateLimitKey {
  /** The limit the request counts towards. The path is not added to it. */
  key: string;
  /** Another limit that also refuses the request once it is used up. The request does not count towards it. */
  blockedByKey?: string;
}

/** Returns undefined for a request that is not limited. */
export type RateLimitKeyResolver = (c: Context) => RateLimitKey | undefined | Promise<RateLimitKey | undefined>;

/**
 * Limits each client address separately on each path, unless `resolveKey` groups requests differently.
 * Counts every method. CORS preflights are not counted where the CORS middleware runs first, because it answers them.
 */
export function createRateLimitMiddleware(
  options: RateLimitOptions,
  resolveKey?: RateLimitKeyResolver,
): MiddlewareHandler {
  const buckets = new Map<string, RateLimitBucket>();

  return async (c, next) => {
    if (!options.enabled) {
      await next();
      return;
    }

    const now = Date.now();
    if (options.maxBuckets > 0 && buckets.size >= options.maxBuckets) {
      evictExpiredBuckets(buckets, now);
      trimOldestBuckets(buckets, options.maxBuckets);
    }

    const limit: RateLimitKey | undefined = resolveKey
      ? await resolveKey(c)
      : { key: `${clientAddressKey(c, options.trustProxy)}:${c.req.path}` };
    if (!limit) {
      await next();
      return;
    }
    const { key, blockedByKey } = limit;
    const liveBucket = (bucketKey: string) => {
      const bucket = buckets.get(bucketKey);
      return bucket && bucket.resetAt > now ? bucket : undefined;
    };
    const refuse = (resetAt: number): never => {
      c.header("X-RateLimit-Limit", String(options.max));
      c.header("X-RateLimit-Remaining", "0");
      c.header("X-RateLimit-Reset", String(Math.ceil(resetAt / 1000)));
      throw new TooManyRequestsError("Too many requests. Please try again later.");
    };

    const blocking = blockedByKey === undefined ? undefined : liveBucket(blockedByKey);
    if (blocking && blocking.count >= options.max) refuse(blocking.resetAt);

    const bucket = liveBucket(key) ?? { count: 0, resetAt: now + options.windowMs };
    if (bucket.count >= options.max) refuse(bucket.resetAt);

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

/** The part of a rate limit key that stands for the client. Use it instead of the address, which IPv6 clients can vary. */
export function clientAddressKey(c: Context, trustProxy: boolean): string {
  return networkClient(clientAddress(c, trustProxy));
}

function connectionAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    // getConnInfo throws when the request did not come through the Node.js server.
    return undefined;
  }
}
