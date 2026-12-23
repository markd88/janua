import type { JanuaStore } from "../db/store.js";
import type { ConversationMessage, ConversationRecord } from "./conversation-types.js";

export type ConversationService = ReturnType<typeof createConversationService>;

export function createConversationService({ store }: { store: JanuaStore }) {
  return {
    /**
     * Opens the conversation or extends its expiry.
     * Throws UnauthorizedError (SITE_TOKEN_INVALID) when it belongs to another visitor.
     */
    ensure(input: { conversationId: string; visitorId: string }): ConversationRecord {
      return store.ensureConversation(input);
    },

    appendMessage(input: { conversationId: string; visitorId: string; message: ConversationMessage }): void {
      store.appendMessage(input);
    },

    /** The last `limit` messages, oldest first. */
    loadRecent(input: { conversationId: string; visitorId: string; limit: number }): ConversationMessage[] {
      return store.loadRecentMessages(input);
    },

    loadAll(conversationId: string): ConversationMessage[] {
      return store.loadConversationMessages(conversationId);
    },

    cleanupExpired(now: Date): { conversationsDeleted: number; messagesDeleted: number } {
      return store.cleanupExpiredConversations(now);
    },
  };
}
