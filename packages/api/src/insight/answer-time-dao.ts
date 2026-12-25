import { sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { answerTimes } from "../db/schema.js";
import type { AnswerMeasure } from "./insight-types.js";

export type AnswerTimeDao = ReturnType<typeof createAnswerTimeDao>;

export function createAnswerTimeDao(db: Database) {
  return {
    /** Runs the work in one transaction. */
    transaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /** Adds one answer that took `ms` to the bucket `upToMs`. The day is `YYYY-MM-DD`. */
    add({ day, measure, upToMs, ms }: { day: string; measure: AnswerMeasure; upToMs: number; ms: number }): void {
      db.insert(answerTimes)
        .values({ day, measure, upToMs, count: 1, totalMs: ms })
        .onConflictDoUpdate({
          target: [answerTimes.day, answerTimes.measure, answerTimes.upToMs],
          set: { count: sql`${answerTimes.count} + 1`, totalMs: sql`${answerTimes.totalMs} + ${ms}` },
        })
        .run();
    },
  };
}
