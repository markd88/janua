import { asc, desc, eq, exists, getTableColumns, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { knowledgePassages, knowledgeSources } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import type { ContentSource, ContentSourceListItem, SourceSummary } from "./knowledge-types.js";
import { readFailureOf } from "./read-failure-util.js";

const storedWarningsSchema = z.array(z.string());

/** What reading a source changes. */
type SourceState = Pick<ContentSource, "status" | "warnings" | "pagesFound" | "pagesRead"> & { error: string | null };

type SourceRow = typeof knowledgeSources.$inferSelect;

/** The text is apart from the rest, because the list does not load it. */
const { text: textColumn, ...listColumns } = getTableColumns(knowledgeSources);

/** The number of passages of the source that a query selects. */
const passageCount = sql<number>`(SELECT count(*) FROM ${knowledgePassages} WHERE ${knowledgePassages.sourceId} = ${knowledgeSources}.id)`;

export type SourceDao = ReturnType<typeof createSourceDao>;

export function createSourceDao(db: Database) {
  function get(id: string): ContentSource | undefined {
    const found = db
      .select({ row: { ...listColumns, text: textColumn }, passageCount })
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, id))
      .get();
    return found && toContentSource(found.row, found.passageCount);
  }

  function write(
    id: string,
    { warnings, ...changes }: Partial<Pick<ContentSource, "name" | "text" | "updatedAt"> & SourceState>,
  ): void {
    db.update(knowledgeSources)
      .set({ ...changes, warnings: warnings && JSON.stringify(warnings) })
      .where(eq(knowledgeSources.id, id))
      .run();
  }

  return {
    get,

    /** Runs the work in one transaction, so that writes to sources and passages happen together or not at all. */
    inTransaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /** Most recently updated first. */
    list(): ContentSourceListItem[] {
      return db
        .select({ row: listColumns, passageCount })
        .from(knowledgeSources)
        .orderBy(desc(knowledgeSources.updatedAt))
        .all()
        .map((found) => toListItem(found.row, found.passageCount));
    },

    /** The IDs of the sources that are waiting or being read: the one being read first, then in the order added. */
    listUnfinishedIds(): string[] {
      return db
        .select({ id: knowledgeSources.id })
        .from(knowledgeSources)
        .where(inArray(knowledgeSources.status, ["waiting", "reading"]))
        .orderBy(
          sql`${knowledgeSources.status} = 'waiting'`,
          asc(knowledgeSources.createdAt),
          sql`${knowledgeSources}.rowid`,
        )
        .all()
        .map(({ id }) => id);
    },

    /** The sources that have passages, most recently updated first. */
    listWithPassages(): SourceSummary[] {
      const passages = db
        .select({ id: knowledgePassages.id })
        .from(knowledgePassages)
        .where(eq(knowledgePassages.sourceId, knowledgeSources.id));
      return db
        .select({ id: knowledgeSources.id, type: knowledgeSources.type, name: knowledgeSources.name })
        .from(knowledgeSources)
        .where(exists(passages))
        .orderBy(desc(knowledgeSources.updatedAt))
        .all();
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

    /** For new content. Sets the time of the last update. */
    update(id: string, changes: Partial<Pick<ContentSource, "name" | "text"> & SourceState>): void {
      write(id, { ...changes, updatedAt: new Date().toISOString() });
    },

    /** The content is the same as before, so the time of the last update stays. */
    setState(id: string, changes: Partial<SourceState>): void {
      write(id, changes);
    },

    /** Deletes the source and, by the foreign key, its passages. */
    delete(id: string): boolean {
      return db.delete(knowledgeSources).where(eq(knowledgeSources.id, id)).run().changes > 0;
    },
  };
}

function toContentSource({ text, ...row }: SourceRow, passages: number): ContentSource {
  return { ...toListItem(row, passages), text: text ?? undefined };
}

function toListItem(row: Omit<SourceRow, "text">, passages: number): ContentSourceListItem {
  const { url, ...source } = row;
  const error = row.error ?? undefined;
  const warnings = parseStoredJson(storedWarningsSchema, row.warnings, "source warnings");
  return {
    ...source,
    url: url ?? undefined,
    error,
    warnings,
    readFailure: readFailureOf({ status: row.status, error, warnings }),
    passageCount: passages,
  };
}
