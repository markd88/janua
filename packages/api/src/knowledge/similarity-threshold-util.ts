/** What counts as similar differs per model: some give unrelated texts a high similarity. */
const MIN_SIMILARITY: Record<string, number> = {
  "text-embedding-3-small": 0.35,
  "nomic-embed-text": 0.55,
};
const DEFAULT_MIN_SIMILARITY = 0.5;

/** Texts less similar than this are not about the same thing. Takes a model with or without a tag, such as `:v1.5`. */
export function minSimilarityFor(model: string): number {
  return MIN_SIMILARITY[model.split(":")[0]] ?? DEFAULT_MIN_SIMILARITY;
}
