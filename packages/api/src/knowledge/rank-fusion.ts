const RANK_CONSTANT = 60;

/**
 * Merges ranked lists by reciprocal rank: an entry adds `boost / (60 + its place)` to the score of its key, places
 * counting from 1. Best first; equal scores keep the order in which their keys first appeared.
 */
export function fuseRanks<T>(
  lists: Array<Array<{ key: string; item: T; boost?: number }>>,
): Array<{ key: string; item: T; score: number }> {
  const results = new Map<string, { key: string; item: T; score: number }>();
  for (const list of lists) {
    list.forEach(({ key, item, boost = 1 }, index) => {
      const result = results.get(key) ?? { key, item, score: 0 };
      result.score += boost / (RANK_CONSTANT + index + 1);
      results.set(key, result);
    });
  }
  return [...results.values()].sort((a, b) => b.score - a.score);
}
