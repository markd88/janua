import { asc, between, desc, lt, max, min, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { knowledgeMatchCounts } from "../db/schema.js";
import type { KnowledgeMatch } from "../knowledge/knowledge-types.js";

export type KnowledgeMatchDao = ReturnType<typeof createKnowledgeMatchDao>;

/** Days are `YYYY-MM-DD`. */
export function createKnowledgeMatchDao(db: Database) {
  return {
    /** Adds 1, and keeps the label as it is now. */
    add(day: string, { kind, key, label }: KnowledgeMatch): void {
      db.insert(knowledgeMatchCounts)
        .values({ day, kind, key, label, count: 1 })
        .onConflictDoUpdate({
          target: [knowledgeMatchCounts.day, knowledgeMatchCounts.kind, knowledgeMatchCounts.key],
          set: { label, count: sql`${knowledgeMatchCounts.count} + 1` },
        })
        .run();
    },

    /**
     * The entries that matched most from `from` to `to`, both included, each with its newest label. Entries with the same
     * count are in the order of their labels.
     */
    top(from: string, to: string, limit: number): Array<KnowledgeMatch & { count: number }> {
      const { day, kind, key, label, count } = knowledgeMatchCounts;
      const total = sql<number>`sum(${count})`;
      return (
        db
          // SQLite takes the label from the row that has the latest day.
          .select({ kind, key, label, count: total, lastDay: max(day) })
          .from(knowledgeMatchCounts)
          .where(between(day, from, to))
          .groupBy(kind, key)
          .orderBy(desc(total), asc(label), asc(kind), asc(key))
          .limit(limit)
          .all()
      );
    },

    /** The first day with any match, or null. */
    firstDay(): string | null {
      return (
        db
          .select({ day: min(knowledgeMatchCounts.day) })
          .from(knowledgeMatchCounts)
          .get()?.day ?? null
      );
    },

    /** Deletes the days before this one, and says how many rows that were. */
    deleteBefore(day: string): number {
      return db.delete(knowledgeMatchCounts).where(lt(knowledgeMatchCounts.day, day)).run().changes;
    },
  };
}
