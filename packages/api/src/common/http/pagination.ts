import type { Context } from "hono";

export interface PaginationInput {
  page: number;
  limit: number;
}

export interface Page<T> {
  items: T[];
  pagination: PaginationInput & { total: number };
}

/** Reads `page` and `limit` from the query, falling back to page 1 of 20. */
export function parsePagination(c: Context): PaginationInput {
  return {
    page: clampInteger(c.req.query("page"), 1, 10_000, 1),
    limit: clampInteger(c.req.query("limit"), 1, 100, 20),
  };
}

export function paginate<T>(items: T[], input: PaginationInput): Page<T> {
  const start = (input.page - 1) * input.limit;
  return {
    items: items.slice(start, start + input.limit),
    pagination: { ...input, total: items.length },
  };
}

function clampInteger(value: string | undefined, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}
