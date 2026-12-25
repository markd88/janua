/**
 * A time limit for work that does not wait for anything, on content from someone else's website. The caller asks between
 * small steps, and stops when the time is used up. A crawl has a thread of its own, so nobody else waits for this work,
 * but one page made to be slow must not use up the time of the whole website.
 */
export function createWorkBudget(limitMs: number): { isSpent(): boolean } {
  const startedAt = performance.now();
  return { isSpent: () => performance.now() - startedAt > limitMs };
}
