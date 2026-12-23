import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { knowledge } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import type { QaPair, QaPairInput } from "./knowledge-types.js";

const storedTagsSchema = z.array(z.string());

export type KnowledgeDao = ReturnType<typeof createKnowledgeDao>;

export function createKnowledgeDao(db: Database) {
  return {
    /** Most recently updated first. */
    list(): QaPair[] {
      return db.select().from(knowledge).orderBy(desc(knowledge.updatedAt)).all().map(toQaPair);
    },

    /** Updates the pair with this id, or creates one when there is none. */
    upsert({ id = crypto.randomUUID(), question, answer, tags }: QaPairInput & { id?: string }): QaPair {
      const now = new Date().toISOString();
      const content = { question, answer, tags: JSON.stringify(tags), updatedAt: now };
      const row = db
        .insert(knowledge)
        .values({ id, ...content, createdAt: now })
        .onConflictDoUpdate({ target: knowledge.id, set: content })
        .returning()
        .get();
      return toQaPair(row);
    },

    delete(id: string): boolean {
      return db.delete(knowledge).where(eq(knowledge.id, id)).run().changes > 0;
    },
  };
}

function toQaPair(row: typeof knowledge.$inferSelect): QaPair {
  return { ...row, tags: parseStoredJson(storedTagsSchema, row.tags, "knowledge tags") };
}
