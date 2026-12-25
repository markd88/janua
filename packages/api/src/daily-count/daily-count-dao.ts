import { sql } from "drizzle-orm";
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
  };
}
