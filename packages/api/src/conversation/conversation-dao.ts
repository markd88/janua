import { asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { conversations, messages } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import { knowledgeSourceSchema } from "../knowledge/knowledge-types.js";
import type { ConversationMessage, ConversationRecord } from "./conversation-types.js";

const storedSourcesSchema = z.array(knowledgeSourceSchema);

// Messages saved in the same millisecond keep the order they were saved in.
const insertionOrder = sql`rowid`;

export type ConversationDao = ReturnType<typeof createConversationDao>;

export function createConversationDao(db: Database) {
  return {
    /** Creates the conversation. If it exists, only its `updatedAt` and `expiresAt` change. */
    ensure(conversation: ConversationRecord): ConversationRecord {
      const { updatedAt, expiresAt } = conversation;
      return db
        .insert(conversations)
        .values(conversation)
        .onConflictDoUpdate({ target: conversations.id, set: { updatedAt, expiresAt } })
        .returning()
        .get();
    },

    get(id: string): ConversationRecord | undefined {
      return db.select().from(conversations).where(eq(conversations.id, id)).get();
    },

    hasMessages(conversationId: string): boolean {
      const first = db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .limit(1)
        .get();
      return first !== undefined;
    },

    appendMessage({ conversationId, message }: { conversationId: string; message: ConversationMessage }): void {
      const { role, content, sources = [], createdAt } = message;
      db.insert(messages)
        .values({
          id: crypto.randomUUID(),
          conversationId,
          role,
          content,
          sources: JSON.stringify(sources),
          createdAt,
        })
        .run();
    },

    /** The last `limit` messages, oldest first. */
    loadRecent({ conversationId, limit }: { conversationId: string; limit: number }): ConversationMessage[] {
      return db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt), desc(insertionOrder))
        .limit(limit)
        .all()
        .map(toConversationMessage)
        .reverse();
    },

    loadAll(id: string): ConversationMessage[] {
      return db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, id))
        .orderBy(asc(messages.createdAt), asc(insertionOrder))
        .all()
        .map(toConversationMessage);
    },

    deleteExpired(now: Date): { conversationsDeleted: number; messagesDeleted: number } {
      const expired = lt(conversations.expiresAt, now.toISOString());
      return db.transaction((tx) => {
        const expiredIds = tx.select({ id: conversations.id }).from(conversations).where(expired);
        // Deleted explicitly rather than by the cascade, to count them.
        const messagesDeleted = tx.delete(messages).where(inArray(messages.conversationId, expiredIds)).run().changes;
        const conversationsDeleted = tx.delete(conversations).where(expired).run().changes;
        return { conversationsDeleted, messagesDeleted };
      });
    },
  };
}

function toConversationMessage(row: typeof messages.$inferSelect): ConversationMessage {
  const { role, content, createdAt } = row;
  return { role, content, sources: parseStoredJson(storedSourcesSchema, row.sources, "message sources"), createdAt };
}
