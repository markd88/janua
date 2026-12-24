import { setImmediate as nextTurn } from "node:timers/promises";

/** After this much work without a pause, other requests to the server get their turn. */
const MAX_BLOCKING_MS = 50;

export type WorkBudget = ReturnType<typeof createWorkBudget>;

/**
 * Keeps work on content from someone else's website from holding up the server. Between small steps, the caller pauses
 * when `needsPause` says so, and stops when `isSpent` does. Only the time of the work counts, not that of the pauses.
 */
export function createWorkBudget(signal: AbortSignal, limitMs = Infinity) {
  let usedMs = 0;
  let resumedAt = performance.now();
  return {
    needsPause: () => performance.now() - resumedAt >= MAX_BLOCKING_MS,
    isSpent: () => usedMs + performance.now() - resumedAt > limitMs,
    /** Rejects with the reason of the signal once that is aborted. */
    async pause(): Promise<void> {
      usedMs += performance.now() - resumedAt;
      await nextTurn();
      signal.throwIfAborted();
      resumedAt = performance.now();
    },
  };
}
