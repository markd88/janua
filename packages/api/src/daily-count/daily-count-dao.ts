import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { dailyCounts } from "../db/schema.js";
import type { DailyMetric } from "./daily-count-types.js";

export type DailyCountDao = ReturnType<typeof createDailyCountDao>;

export function createDailyCountDao(db: Database) {
  return {
    /** Adds 1. The day is `YYYY-MM-DD`. */
    increment(day: string, metric: DailyMetric): void {
      db.insert(dailyCounts)
        .values({ day, metric, count: 1 })
        .onConflictDoUpdate({
          target: [dailyCounts.day, dailyCounts.metric],
          set: { count: sql`${dailyCounts.count} + 1` },
        })
        .run();
    },

    /** 0 if nothing was counted. The day is `YYYY-MM-DD`. */
    get(day: string, metric: DailyMetric): number {
      const row = db
        .select()
        .from(dailyCounts)
        .where(and(eq(dailyCounts.day, day), eq(dailyCounts.metric, metric)))
        .get();
      return row?.count ?? 0;
    },

    /** Whether there is a count of any day. */
    has(metric: DailyMetric): boolean {
      return db.select().from(dailyCounts).where(eq(dailyCounts.metric, metric)).limit(1).get() !== undefined;
    },
  };
}
