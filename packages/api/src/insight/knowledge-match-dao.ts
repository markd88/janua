import { lt, sql } from "drizzle-orm";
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

    /** Deletes the days before this one, and says how many rows that were. */
    deleteBefore(day: string): number {
      return db.delete(knowledgeMatchCounts).where(lt(knowledgeMatchCounts.day, day)).run().changes;
    },
  };
}
