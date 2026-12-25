import { setImmediate as nextTurn } from "node:timers/promises";
import type { DeliveryClock } from "../src/lead/lead-delivery-service.js";

/** A clock that only moves when the test says so. */
export function createFakeDeliveryClock(start = Date.UTC(2026, 0, 1)) {
  let time = start;
  const timers = new Set<{ work: () => void; due: number }>();
  const clock: DeliveryClock = {
    now: () => time,
    setTimer(work, delayMs) {
      const timer = { work, due: time + delayMs };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  };

  return {
    clock,

    /** How many timers are set. */
    timerCount: () => timers.size,

    /** Calls each timer that is due by then, at its time, and lets what it starts go on until it waits. */
    async advance(ms: number): Promise<void> {
      const end = time + ms;
      for (;;) {
        await nextTurn();
        const [timer] = [...timers].filter(({ due }) => due <= end).sort((a, b) => a.due - b.due);
        if (!timer) break;
        timers.delete(timer);
        time = Math.max(time, timer.due);
        timer.work();
      }
      time = end;
    },
  };
}
