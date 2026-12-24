import { withTimeLimit } from "../../common/time/time-limit.js";

const BATCH_SIZE = 64;
/** So that a provider that hangs does not hold up what waits for it. */
export const REQUEST_TIMEOUT_MS = 60_000;

/**
 * Has the texts embedded in batches, one after the other, with a time limit for each. Returns their vectors normalised,
 * in the same order.
 */
export async function embedInBatches(
  texts: string[],
  embedBatch: (batch: string[], signal: AbortSignal) => Promise<number[][]>,
  signal?: AbortSignal,
): Promise<Float32Array[]> {
  const vectors: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    const embeddings = await withTimeLimit(REQUEST_TIMEOUT_MS, (limited) => embedBatch(batch, limited), signal);
    if (embeddings.length !== batch.length) {
      throw new Error(`The embedding model returned ${embeddings.length} vectors for ${batch.length} texts`);
    }
    vectors.push(...embeddings.map(toUnitVector));
  }
  return vectors;
}

function toUnitVector(numbers: number[]): Float32Array {
  const length = Math.hypot(...numbers) || 1;
  return Float32Array.from(numbers, (value) => value / length);
}
