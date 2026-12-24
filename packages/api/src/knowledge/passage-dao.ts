import { and, count, countDistinct, eq, inArray, isNotNull, lt, max, ne, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { knowledgePassages, knowledgeSources } from "../db/schema.js";
import type { Passage, PassageDraft, SourceSummary } from "./knowledge-types.js";
import { questionWords } from "./question-words-util.js";
import { blobToVector, needsVector, vectorToBlob } from "./vector-column-util.js";

/** Everything but the vector, which is only for the search. */
const passageColumns = {
  id: knowledgePassages.id,
  sourceId: knowledgePassages.sourceId,
  pageUrl: knowledgePassages.pageUrl,
  pageTitle: knowledgePassages.pageTitle,
  heading: knowledgePassages.heading,
  content: knowledgePassages.content,
};

const sourceColumns = { id: knowledgeSources.id, type: knowledgeSources.type, name: knowledgeSources.name };

export interface FoundPassage {
  passage: Passage;
  source: SourceSummary;
}

export type PassageDao = ReturnType<typeof createPassageDao>;

export function createPassageDao(db: Database) {
  return {
    /** Puts the drafts in the place of the source's passages, as its next generation, in one transaction. */
    replaceForSource(sourceId: string, drafts: PassageDraft[]): void {
      db.transaction((tx) => {
        const current = tx
          .select({ generation: max(knowledgePassages.generation) })
          .from(knowledgePassages)
          .where(eq(knowledgePassages.sourceId, sourceId))
          .get();
        const generation = (current?.generation ?? 0) + 1;
        for (const draft of drafts) {
          tx.insert(knowledgePassages)
            .values({ ...draft, id: crypto.randomUUID(), sourceId, generation })
            .run();
        }
        tx.delete(knowledgePassages)
          .where(and(eq(knowledgePassages.sourceId, sourceId), lt(knowledgePassages.generation, generation)))
          .run();
      });
    },

    countAll(): number {
      return db.select({ total: count() }).from(knowledgePassages).get()?.total ?? 0;
    },

    /** The number of different pages that the source has passages of. */
    countPages(sourceId: string): number {
      return (
        db
          .select({ total: countDistinct(knowledgePassages.pageUrl) })
          .from(knowledgePassages)
          .where(eq(knowledgePassages.sourceId, sourceId))
          .get()?.total ?? 0
      );
    },

    /** The different titles of the pages of websites, in the order they were first stored. */
    listPageTitles(limit: number): string[] {
      return db
        .select({ title: knowledgePassages.pageTitle })
        .from(knowledgePassages)
        .where(and(isNotNull(knowledgePassages.pageUrl), ne(knowledgePassages.pageTitle, "")))
        .groupBy(knowledgePassages.pageTitle)
        .orderBy(sql`min(${knowledgePassages}.rowid)`)
        .limit(limit)
        .all()
        .map((row) => row.title);
    },

    /** The passages that share a word with the question, best first. */
    searchByWords(question: string, limit: number): FoundPassage[] {
      // Quoted, so that no word is read as part of the query language.
      const query = questionWords(question)
        .map((word) => `"${word}"`)
        .join(" OR ");
      if (!query) return [];
      return db
        .select({ passage: passageColumns, source: sourceColumns })
        .from(knowledgePassages)
        .innerJoin(sql`knowledge_passages_fts`, sql`knowledge_passages_fts.rowid = ${knowledgePassages}.rowid`)
        .innerJoin(knowledgeSources, eq(knowledgeSources.id, knowledgePassages.sourceId))
        .where(sql`knowledge_passages_fts MATCH ${query}`)
        .orderBy(sql`bm25(knowledge_passages_fts)`)
        .limit(limit)
        .all()
        .map(({ passage, source }) => ({ passage: toPassage(passage), source }));
    },

    /**
     * For each of the passages, where it holds each of the words: an entry per word, empty if it does not. Matches words
     * as `searchByWords` does, so two forms of one word are in the same place.
     */
    findWords(ids: string[], words: string[]): Map<string, string[][]> {
      const places = new Map(ids.map((id) => [id, words.map((): string[] => [])]));
      const rowids = db
        .select({ rowid: sql`${knowledgePassages}.rowid` })
        .from(knowledgePassages)
        .where(inArray(knowledgePassages.id, ids));
      words.forEach((word, index) => {
        const found = db
          .select({
            id: knowledgePassages.id,
            // The text with the word marked wherever it occurs.
            place: sql<string>`highlight(knowledge_passages_fts, 0, char(1), char(2)) || char(3) ||
              highlight(knowledge_passages_fts, 1, char(1), char(2))`,
          })
          .from(knowledgePassages)
          .innerJoin(sql`knowledge_passages_fts`, sql`knowledge_passages_fts.rowid = ${knowledgePassages}.rowid`)
          .where(sql`knowledge_passages_fts MATCH ${`"${word}"`} AND knowledge_passages_fts.rowid IN ${rowids}`)
          .all();
        for (const { id, place } of found) places.get(id)![index] = [place];
      });
      return places;
    },

    /** The passages with these IDs that still exist, in any order. */
    listByIds(ids: string[]): FoundPassage[] {
      return db
        .select({ passage: passageColumns, source: sourceColumns })
        .from(knowledgePassages)
        .innerJoin(knowledgeSources, eq(knowledgeSources.id, knowledgePassages.sourceId))
        .where(inArray(knowledgePassages.id, ids))
        .all()
        .map(({ passage, source }) => ({ passage: toPassage(passage), source }));
    },

    /** The passages of the source without a vector of the model. */
    listToEmbed(sourceId: string, model: string): Passage[] {
      return db
        .select(passageColumns)
        .from(knowledgePassages)
        .where(and(eq(knowledgePassages.sourceId, sourceId), needsVector(knowledgePassages.embeddingModel, model)))
        .all()
        .map(toPassage);
    },

    /** Stores the vectors of the passages that still exist, in one transaction. */
    setVectors(model: string, entries: Array<{ id: string; vector: Float32Array }>): void {
      db.transaction((tx) => {
        for (const { id, vector } of entries) {
          tx.update(knowledgePassages)
            .set({ embedding: vectorToBlob(vector), embeddingModel: model })
            .where(eq(knowledgePassages.id, id))
            .run();
        }
      });
    },

    hasVectors(model: string): boolean {
      const found = db
        .select({ id: knowledgePassages.id })
        .from(knowledgePassages)
        .where(eq(knowledgePassages.embeddingModel, model))
        .limit(1)
        .get();
      return found !== undefined;
    },

    listVectors(model: string): Array<{ id: string; vector: Float32Array }> {
      return db
        .select({ id: knowledgePassages.id, embedding: knowledgePassages.embedding })
        .from(knowledgePassages)
        .where(eq(knowledgePassages.embeddingModel, model))
        .all()
        .flatMap(({ id, embedding }) => (embedding ? [{ id, vector: blobToVector(embedding) }] : []));
    },
  };
}

function toPassage(row: Omit<Passage, "pageUrl"> & { pageUrl: string | null }): Passage {
  return { ...row, pageUrl: row.pageUrl ?? undefined };
}
