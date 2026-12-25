import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { knowledge, settings } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import type { QaPair, QaPairInput } from "./knowledge-types.js";
import { blobToVector, needsVector, vectorToBlob } from "./vector-column-util.js";

const DEMO_SEEDED_KEY = "demo_content_seeded";

const storedTagsSchema = z.array(z.string());

/** Everything but the vector, which is only for the search. */
const qaPairColumns = {
  id: knowledge.id,
  question: knowledge.question,
  answer: knowledge.answer,
  tags: knowledge.tags,
  createdAt: knowledge.createdAt,
  updatedAt: knowledge.updatedAt,
};

type QaPairRow = Omit<typeof knowledge.$inferSelect, "embedding" | "embeddingModel">;

export type KnowledgeDao = ReturnType<typeof createKnowledgeDao>;

export function createKnowledgeDao(db: Database) {
  return {
    /** Runs the work in one transaction. What other DAOs write in it belongs to it too. */
    inTransaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /** Most recently updated first. */
    list(): QaPair[] {
      return db.select(qaPairColumns).from(knowledge).orderBy(desc(knowledge.updatedAt)).all().map(toQaPair);
    },

    create({ id = crypto.randomUUID(), question, answer, tags }: QaPairInput & { id?: string }): QaPair {
      const now = new Date().toISOString();
      const row = db
        .insert(knowledge)
        .values({ id, question, answer, tags: JSON.stringify(tags), createdAt: now, updatedAt: now })
        .returning(qaPairColumns)
        .get();
      return toQaPair(row);
    },

    /** Also removes the vector, which was made from the old text. */
    update(id: string, { question, answer, tags }: QaPairInput): QaPair | undefined {
      const row: QaPairRow | undefined = db
        .update(knowledge)
        .set({
          question,
          answer,
          tags: JSON.stringify(tags),
          updatedAt: new Date().toISOString(),
          embedding: null,
          embeddingModel: null,
        })
        .where(eq(knowledge.id, id))
        .returning(qaPairColumns)
        .get();
      return row && toQaPair(row);
    },

    delete(id: string): boolean {
      return db.delete(knowledge).where(eq(knowledge.id, id)).run().changes > 0;
    },

    /** The FAQs without a vector of the model. */
    listToEmbed(model: string): QaPair[] {
      return db
        .select(qaPairColumns)
        .from(knowledge)
        .where(needsVector(knowledge.embeddingModel, model))
        .all()
        .map(toQaPair);
    },

    /** Stores the vector made from this question and answer, unless the FAQ has changed since. */
    setVector({ id, question, answer }: QaPair, model: string, vector: Float32Array): void {
      db.update(knowledge)
        .set({ embedding: vectorToBlob(vector), embeddingModel: model })
        .where(and(eq(knowledge.id, id), eq(knowledge.question, question), eq(knowledge.answer, answer)))
        .run();
    },

    hasVectors(model: string): boolean {
      return (
        db.select({ id: knowledge.id }).from(knowledge).where(eq(knowledge.embeddingModel, model)).limit(1).get() !==
        undefined
      );
    },

    listVectors(model: string): Array<{ id: string; vector: Float32Array }> {
      return db
        .select({ id: knowledge.id, embedding: knowledge.embedding })
        .from(knowledge)
        .where(eq(knowledge.embeddingModel, model))
        .all()
        .flatMap(({ id, embedding }) => (embedding ? [{ id, vector: blobToVector(embedding) }] : []));
    },

    /** Whether this database has been through demo seeding. Stays true when the FAQs are deleted. */
    isDemoSeeded(): boolean {
      return db.select().from(settings).where(eq(settings.key, DEMO_SEEDED_KEY)).get() !== undefined;
    },

    markDemoSeeded(): void {
      db.insert(settings).values({ key: DEMO_SEEDED_KEY, value: "true" }).onConflictDoNothing().run();
    },
  };
}

function toQaPair(row: QaPairRow): QaPair {
  return { ...row, tags: parseStoredJson(storedTagsSchema, row.tags, "knowledge tags") };
}
