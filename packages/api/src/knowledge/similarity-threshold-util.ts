/** What counts as similar differs per model: some give unrelated texts a high similarity. */
const MIN_SIMILARITY: Record<string, number> = {
  "text-embedding-3-small": 0.35,
  // Measured with scripts/measure-similarity.ts: questions that belong to a text start near 0.5, and words that
  // belong to none, such as "thanks", reach 0.6.
  "nomic-embed-text": 0.5,
};
const DEFAULT_MIN_SIMILARITY = 0.5;

/** Texts less similar than this are not about the same thing. Takes a model with or without a tag, such as `:v1.5`. */
export function minSimilarityFor(model: string): number {
  return MIN_SIMILARITY[model.split(":")[0]] ?? DEFAULT_MIN_SIMILARITY;
}

/**
 * How much more similar than the minimum a text must be before it counts as found, and not only as worth showing to
 * the model. No model separates the two cleanly, so a link under an answer asks for more than a place in the prompt.
 */
export const CLEAR_MATCH_MARGIN = 0.1;
