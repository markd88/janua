import { and, asc, between, count, desc, eq, lt, max, sql, type SQL } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { unansweredQuestions } from "../db/schema.js";
import type { UnansweredQuestion } from "./insight-types.js";

export type UnansweredQuestionDao = ReturnType<typeof createUnansweredQuestionDao>;

/** Days are `YYYY-MM-DD`. */
export function createUnansweredQuestionDao(db: Database) {
  return {
    /**
     * Adds 1 to a question of that day and keeps its newest text, or adds the question if the day has room for it. One
     * that was turned away also needs room among those.
     */
    add(
      day: string,
      entry: { id: string; question: string; isTurnedAway: boolean },
      { maxPerDay, maxTurnedAwayPerDay }: { maxPerDay: number; maxTurnedAwayPerDay: number },
    ): void {
      const { id, question, isTurnedAway } = entry;
      const isThatDay = eq(unansweredQuestions.day, day);
      const { changes } = db
        .update(unansweredQuestions)
        // Once turned away, it stays marked for that day.
        .set({ question, count: sql`${unansweredQuestions.count} + 1`, ...(isTurnedAway && { isTurnedAway }) })
        .where(and(isThatDay, eq(unansweredQuestions.id, id)))
        .run();
      if (changes > 0) return;
      const rows = (where?: SQL) =>
        db.select({ total: count() }).from(unansweredQuestions).where(and(isThatDay, where)).get()?.total ?? 0;
      if (rows() >= maxPerDay) return;
      if (isTurnedAway && rows(eq(unansweredQuestions.isTurnedAway, true)) >= maxTurnedAwayPerDay) return;
      db.insert(unansweredQuestions).values({ day, id, question, count: 1, isTurnedAway }).run();
    },

    /**
     * Each question once, with its counts from `from` to `to`, both included, and its newest text: those asked most first,
     * then those asked last, then by the text. Never in the order of arrival, because neighbours could come from one
     * visitor.
     */
    list(from: string, to: string): UnansweredQuestion[] {
      const { day, id, question } = unansweredQuestions;
      const total = sql<number>`sum(${unansweredQuestions.count})`;
      const lastAskedOn = sql<string>`${max(day)}`;
      // Not with `max`: SQLite finds the newest text only beside a single `max`.
      const isTurnedAway = sql`sum(${unansweredQuestions.isTurnedAway}) > 0`.mapWith(Boolean);
      return (
        db
          // SQLite takes the text from the row that has the latest day.
          .select({ id, question, count: total, lastAskedOn, isTurnedAway })
          .from(unansweredQuestions)
          .where(between(day, from, to))
          .groupBy(id)
          .orderBy(desc(total), desc(lastAskedOn), asc(question), asc(id))
          .all()
      );
    },

    /** Deletes a question from every day. False if there is none. */
    delete(id: string): boolean {
      return db.delete(unansweredQuestions).where(eq(unansweredQuestions.id, id)).run().changes > 0;
    },

    /** Deletes the days before this one, and says how many rows that were. */
    deleteBefore(day: string): number {
      return db.delete(unansweredQuestions).where(lt(unansweredQuestions.day, day)).run().changes;
    },
  };
}
