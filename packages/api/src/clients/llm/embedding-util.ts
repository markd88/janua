const BATCH_SIZE = 64;

/** Has the texts embedded in batches, one after the other. Returns their vectors normalised, in the same order. */
export async function embedInBatches(
  texts: string[],
  embedBatch: (batch: string[]) => Promise<number[][]>,
): Promise<Float32Array[]> {
  const vectors: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    const embeddings = await embedBatch(batch);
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
