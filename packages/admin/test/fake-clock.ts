import { vi } from "vitest";

/**
 * Moves the fake clock to a point in time, or leaves it when that has passed.
 * With `shouldAdvanceTime` the clock also moves by itself, so advancing by a fixed amount would overshoot.
 */
export async function advanceClockTo(time: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(Math.max(0, time - Date.now()));
}
