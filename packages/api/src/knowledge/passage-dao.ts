import { and, count, eq, isNotNull, lt, max, ne, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { knowledgePassages, knowledgeSources } from "../db/schema.js";
import type { ContentSource, Passage, PassageDraft } from "./knowledge-types.js";
import { questionWords } from "./question-words-util.js";
import { passageCount, toContentSource } from "./source-dao.js";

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
    searchByWords(question: string, limit: number): Array<{ passage: Passage; source: ContentSource }> {
      // Quoted, so that no word is read as part of the query language.
      const query = questionWords(question)
        .map((word) => `"${word}"`)
        .join(" OR ");
      if (!query) return [];
      return db
        .select({ passage: knowledgePassages, source: knowledgeSources, passageCount })
        .from(knowledgePassages)
        .innerJoin(sql`knowledge_passages_fts`, sql`knowledge_passages_fts.rowid = ${knowledgePassages}.rowid`)
        .innerJoin(knowledgeSources, eq(knowledgeSources.id, knowledgePassages.sourceId))
        .where(sql`knowledge_passages_fts MATCH ${query}`)
        .orderBy(sql`bm25(knowledge_passages_fts)`)
        .limit(limit)
        .all()
        .map((found) => ({
          passage: toPassage(found.passage),
          source: toContentSource(found.source, found.passageCount),
        }));
    },
  };
}

function toPassage(row: typeof knowledgePassages.$inferSelect): Passage {
  const { id, sourceId, pageUrl, pageTitle, heading, content } = row;
  return { id, sourceId, pageUrl: pageUrl ?? undefined, pageTitle, heading, content };
}
