import type { ContentSource } from "./knowledge-types.js";

/** Begins the warning about a reading that failed while the passages of an earlier one stay in use. */
export const RECRAWL_FAILED_WARNING = "The last re-crawl failed: ";

/** Why the last reading failed, whether or not an earlier one is still in use. Undefined if it did not fail. */
export function readFailureOf({
  status,
  error,
  warnings,
}: Pick<ContentSource, "status" | "error" | "warnings">): string | undefined {
  if (status === "failed") return error;
  return warnings.find((warning) => warning.startsWith(RECRAWL_FAILED_WARNING))?.slice(RECRAWL_FAILED_WARNING.length);
}
