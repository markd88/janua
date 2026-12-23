import type { z } from "zod";

/**
 * Reads a JSON column. `name` says what was stored, for the error message.
 * A bad value throws a plain Error: a ZodError would be reported as the client's mistake.
 */
export function parseStoredJson<T>(schema: z.ZodType<T>, json: string, name: string): T {
  const parsed = schema.safeParse(JSON.parse(json));
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`);
  throw new Error(`Stored ${name} is invalid: ${fields.join("; ")}`);
}
