export interface VectorEntry {
  key: string;
  vector: Float32Array;
}

/** Holds vectors of length 1 in memory and compares a query with every one of them. */
export function createVectorIndex() {
  let entries: VectorEntry[] = [];

  return {
    replaceAll(newEntries: VectorEntry[]): void {
      entries = newEntries;
    },

    /**
     * The nearest entries at or above the threshold, nearest first. Vectors of another length than the query come from
     * another model and are skipped.
     */
    search(query: Float32Array, limit: number, threshold: number): Array<{ key: string; similarity: number }> {
      const found: Array<{ key: string; similarity: number }> = [];
      for (const { key, vector } of entries) {
        if (vector.length !== query.length) continue;
        const similarity = dotProduct(vector, query);
        if (similarity >= threshold) found.push({ key, similarity });
      }
      return found.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
    },
  };
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) sum += a[index] * b[index];
  return sum;
}
