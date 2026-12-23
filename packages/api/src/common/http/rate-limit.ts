export interface RateLimitOptions {
  enabled: boolean;
  windowMs: number;
  max: number;
  trustProxy: boolean;
  maxBuckets: number;
}
