import { UnauthorizedError } from "../common/error/app-error.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { SiteService } from "../site/site-service.js";
import type { ConversationDao } from "./conversation-dao.js";
import type { ConversationMessage, ConversationRecord, VisitorRequest } from "./conversation-types.js";

const CONVERSATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESTORED_MESSAGE_LIMIT = 50;

export type ConversationService = ReturnType<typeof createConversationService>;

export function createConversationService({
  conversationDao,
  siteService,
  dailyCountService,
}: {
  conversationDao: ConversationDao;
  siteService: SiteService;
  dailyCountService: DailyCountService;
}) {
  /**
   * Opens the conversation or extends its expiry.
   * Throws UnauthorizedError (SITE_TOKEN_INVALID) when it belongs to another visitor.
   */
  function ensure({ conversationId, visitorId }: { conversationId: string; visitorId: string }): ConversationRecord {
    const existing = conversationDao.get(conversationId);
    if (existing && existing.visitorId !== visitorId) {
      throw new UnauthorizedError("SITE_TOKEN_INVALID", "Conversation visitor mismatch");
    }
    const now = new Date();
    return conversationDao.ensure({
      id: conversationId,
      visitorId,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + CONVERSATION_TTL_MS).toISOString(),
    });
  }

  return {
    ensure,

    /** Reopens a returning visitor's conversation. Throws UnauthorizedError (SITE_TOKEN_INVALID) for a bad token. */
    restore({ siteToken, conversationId, visitorId }: VisitorRequest): {
      conversationId: string;
      messages: ConversationMessage[];
      expiresAt: string;
    } {
      siteService.assertSiteToken(siteToken);
      const { expiresAt } = ensure({ conversationId, visitorId });
      const messages = conversationDao.loadRecent({ conversationId, limit: RESTORED_MESSAGE_LIMIT });
      return { conversationId, messages, expiresAt };
    },

    appendMessage(input: { conversationId: string; visitorId: string; message: ConversationMessage }): void {
      const { conversationId, visitorId, message } = input;
      ensure({ conversationId, visitorId });
      // Not when the conversation is created: the widget does that on every page, before anybody writes.
      const isFirst = !conversationDao.hasMessages(conversationId);
      conversationDao.appendMessage({ conversationId, message });
      if (isFirst) dailyCountService.count("conversation_started");
    },

    /** The last `limit` messages, oldest first. */
    loadRecent(input: { conversationId: string; visitorId: string; limit: number }): ConversationMessage[] {
      const { conversationId, visitorId, limit } = input;
      ensure({ conversationId, visitorId });
      return conversationDao.loadRecent({ conversationId, limit });
    },

    loadAll(conversationId: string): ConversationMessage[] {
      return conversationDao.loadAll(conversationId);
    },

    cleanupExpired(now: Date): { conversationsDeleted: number; messagesDeleted: number } {
      return conversationDao.deleteExpired(now);
    },
  };
}
