import { between, min, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { answerTimes } from "../db/schema.js";
import type { AnswerMeasure } from "./insight-types.js";

/** How many answers of a day are in the bucket `upToMs`, and how long they took together. */
export type AnswerTimeSum = typeof answerTimes.$inferSelect;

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

    /** The sums from `from` to `to`, both included. */
    list(from: string, to: string): AnswerTimeSum[] {
      return db
        .select()
        .from(answerTimes)
        .where(between(answerTimes.day, from, to))
        .all();
    },

    /** The first day with any answer, or null. */
    firstDay(): string | null {
      return (
        db
          .select({ day: min(answerTimes.day) })
          .from(answerTimes)
          .get()?.day ?? null
      );
    },
  };
}
