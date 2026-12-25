import { logFailure } from "../common/error/log-failure.js";
import type { DailyCountDao } from "./daily-count-dao.js";
import type { DailyMetric } from "./daily-count-types.js";

export type DailyCountService = ReturnType<typeof createDailyCountService>;

/** `now` is the system's time unless a test sets it. */
export function createDailyCountService({
  dailyCountDao,
  now = () => new Date(),
}: {
  dailyCountDao: DailyCountDao;
  now?: () => Date;
}) {
  const today = () => now().toISOString().slice(0, "YYYY-MM-DD".length);

  return {
    /** Adds 1 to today's count, in UTC. Never throws. Call it after the transaction, not in it. */
    count(metric: DailyMetric): void {
      try {
        dailyCountDao.increment(today(), metric);
      } catch (error) {
        logFailure("daily_count.failed", error, { metric });
      }
    },

    /** Today's count, in UTC. Never throws: it is 0 when it cannot be read. */
    countToday(metric: DailyMetric): number {
      try {
        return dailyCountDao.get(today(), metric);
      } catch (error) {
        logFailure("daily_count.failed", error, { metric });
        return 0;
      }
    },

    /** Whether it was ever counted. Never throws: it is false when the counts cannot be read. */
    hasCounted(metric: DailyMetric): boolean {
      try {
        return dailyCountDao.has(metric);
      } catch (error) {
        logFailure("daily_count.failed", error, { metric });
        return false;
      }
    },

    /**
     * The counts from `from` to `to`, both included. A metric without a count on a day has no entry. Unlike the others
     * it throws when the counts cannot be read, because the Admin has to say so.
     */
    list(from: string, to: string): Array<{ day: string; metric: DailyMetric; count: number }> {
      return dailyCountDao.list(from, to);
    },

    /** The first day with any count, or null. Throws as `list` does. */
    firstDay(): string | null {
      return dailyCountDao.firstDay();
    },
  };
}
