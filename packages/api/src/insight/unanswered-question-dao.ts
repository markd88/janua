import { and, count, eq, lt, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { unansweredQuestions } from "../db/schema.js";

export type UnansweredQuestionDao = ReturnType<typeof createUnansweredQuestionDao>;

/** Days are `YYYY-MM-DD`. */
export function createUnansweredQuestionDao(db: Database) {
  return {
    /** Adds 1 to a question of that day and keeps its newest text, or adds the question if the day has room for it. */
    add(day: string, { id, question }: { id: string; question: string }, maxPerDay: number): void {
      const isThatDay = eq(unansweredQuestions.day, day);
      const { changes } = db
        .update(unansweredQuestions)
        .set({ question, count: sql`${unansweredQuestions.count} + 1` })
        .where(and(isThatDay, eq(unansweredQuestions.id, id)))
        .run();
      if (changes > 0) return;
      const total = db.select({ total: count() }).from(unansweredQuestions).where(isThatDay).get()?.total ?? 0;
      if (total >= maxPerDay) return;
      db.insert(unansweredQuestions).values({ day, id, question, count: 1 }).run();
    },

    /** Deletes the days before this one, and says how many rows that were. */
    deleteBefore(day: string): number {
      return db.delete(unansweredQuestions).where(lt(unansweredQuestions.day, day)).run().changes;
    },
  };
}
