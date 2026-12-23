import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { knowledge, settings } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import type { QaPair, QaPairInput } from "./knowledge-types.js";

const DEMO_SEEDED_KEY = "demo_content_seeded";

const storedTagsSchema = z.array(z.string());

type QaPairRow = typeof knowledge.$inferSelect;

export type KnowledgeDao = ReturnType<typeof createKnowledgeDao>;

export function createKnowledgeDao(db: Database) {
  return {
    /** Most recently updated first. */
    list(): QaPair[] {
      return db.select().from(knowledge).orderBy(desc(knowledge.updatedAt)).all().map(toQaPair);
    },

    create({ id = crypto.randomUUID(), question, answer, tags }: QaPairInput & { id?: string }): QaPair {
      const now = new Date().toISOString();
      const row = db
        .insert(knowledge)
        .values({ id, question, answer, tags: JSON.stringify(tags), createdAt: now, updatedAt: now })
        .returning()
        .get();
      return toQaPair(row);
    },

    update(id: string, { question, answer, tags }: QaPairInput): QaPair | undefined {
      const row: QaPairRow | undefined = db
        .update(knowledge)
        .set({ question, answer, tags: JSON.stringify(tags), updatedAt: new Date().toISOString() })
        .where(eq(knowledge.id, id))
        .returning()
        .get();
      return row && toQaPair(row);
    },

    delete(id: string): boolean {
      return db.delete(knowledge).where(eq(knowledge.id, id)).run().changes > 0;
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
