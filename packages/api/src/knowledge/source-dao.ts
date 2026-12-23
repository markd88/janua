import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { knowledgePassages, knowledgeSources } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import type { ContentSource } from "./knowledge-types.js";

const storedWarningsSchema = z.array(z.string());

export type SourceRow = typeof knowledgeSources.$inferSelect;

/** The number of passages of the source that a query selects. */
export const passageCount = sql<number>`(SELECT count(*) FROM ${knowledgePassages} WHERE ${knowledgePassages.sourceId} = ${knowledgeSources}.id)`;

export type SourceDao = ReturnType<typeof createSourceDao>;

export function createSourceDao(db: Database) {
  const select = () => db.select({ row: knowledgeSources, passageCount }).from(knowledgeSources);

  function get(id: string): ContentSource | undefined {
    const found = select().where(eq(knowledgeSources.id, id)).get();
    return found && toContentSource(found.row, found.passageCount);
  }

  return {
    get,

    /** Runs the work in one transaction, so that writes to sources and passages happen together or not at all. */
    inTransaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /** Most recently updated first. */
    list(): ContentSource[] {
      return select()
        .orderBy(desc(knowledgeSources.updatedAt))
        .all()
        .map((found) => toContentSource(found.row, found.passageCount));
    },

    create(input: Pick<ContentSource, "type" | "name" | "url" | "text" | "status">): ContentSource {
      const now = new Date().toISOString();
      const row = db
        .insert(knowledgeSources)
        .values({
          ...input,
          id: crypto.randomUUID(),
          warnings: "[]",
          pagesFound: 0,
          pagesRead: 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
      return toContentSource(row, 0);
    },

    update(id: string, changes: Partial<Pick<ContentSource, "name" | "text">>): ContentSource | undefined {
      db.update(knowledgeSources)
        .set({ ...changes, updatedAt: new Date().toISOString() })
        .where(eq(knowledgeSources.id, id))
        .run();
      return get(id);
    },

    /** Deletes the source and, by the foreign key, its passages. */
    delete(id: string): boolean {
      return db.delete(knowledgeSources).where(eq(knowledgeSources.id, id)).run().changes > 0;
    },
  };
}

export function toContentSource(row: SourceRow, passages: number): ContentSource {
  const { url, text, error, warnings, ...source } = row;
  return {
    ...source,
    url: url ?? undefined,
    text: text ?? undefined,
    error: error ?? undefined,
    warnings: parseStoredJson(storedWarningsSchema, warnings, "source warnings"),
    passageCount: passages,
  };
}
