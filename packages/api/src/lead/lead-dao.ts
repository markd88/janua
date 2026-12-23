import { and, desc, eq, gte } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { leads } from "../db/schema.js";
import type { LeadRecord, LeadStatus, NotificationStatus } from "./lead-types.js";

const SAME_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

type LeadRow = typeof leads.$inferSelect;

export type LeadDao = ReturnType<typeof createLeadDao>;

export function createLeadDao(db: Database) {
  /** The conversation's lead, or else one captured in the last 24 hours with the same email. */
  function findExisting({ conversationId, email }: LeadRecord): LeadRow | undefined {
    const sameConversation = conversationId
      ? db.select().from(leads).where(eq(leads.conversationId, conversationId)).get()
      : undefined;
    if (sameConversation || !email) return sameConversation;

    const since = new Date(Date.now() - SAME_EMAIL_WINDOW_MS).toISOString();
    return db
      .select()
      .from(leads)
      .where(and(eq(leads.email, email), gte(leads.createdAt, since)))
      .orderBy(desc(leads.createdAt))
      .get();
  }

  return {
    /**
     * Updates the visitor's existing lead, or creates one when there is none.
     * Returns the lead as stored: an update keeps the id, status, creation time
     * and any contact detail the new submission leaves out.
     */
    upsert(lead: LeadRecord): { id: string; isUpdate: boolean; lead: LeadRecord } {
      const existing = findExisting(lead);
      const submitted = {
        conversationId: lead.conversationId,
        name: lead.name,
        email: lead.email || existing?.email || null,
        phone: lead.phone || existing?.phone || null,
        company: lead.company || existing?.company || null,
        message: lead.message,
        notificationStatus: lead.notificationStatus,
        lastNotifyError: lead.lastNotifyError ?? null,
      };
      if (existing) {
        const row = db.update(leads).set(submitted).where(eq(leads.id, existing.id)).returning().get();
        return { id: row.id, isUpdate: true, lead: toLeadRecord(row) };
      }

      const { id, source, status, createdAt } = lead;
      const row = db
        .insert(leads)
        .values({ id, source, status, createdAt, ...submitted })
        .returning()
        .get();
      return { id, isUpdate: false, lead: toLeadRecord(row) };
    },

    /** Newest first. */
    list(): LeadRecord[] {
      return db.select().from(leads).orderBy(desc(leads.createdAt)).all().map(toLeadRecord);
    },

    updateStatus(id: string, status: LeadStatus): LeadRecord | undefined {
      const row: LeadRow | undefined = db.update(leads).set({ status }).where(eq(leads.id, id)).returning().get();
      return row && toLeadRecord(row);
    },

    updateNotification(id: string, status: NotificationStatus, error?: string): void {
      db.update(leads)
        .set({ notificationStatus: status, lastNotifyError: error ?? null })
        .where(eq(leads.id, id))
        .run();
    },
  };
}

function toLeadRecord(row: LeadRow): LeadRecord {
  return {
    ...row,
    email: row.email ?? undefined,
    phone: row.phone ?? undefined,
    company: row.company ?? undefined,
    lastNotifyError: row.lastNotifyError ?? undefined,
  };
}
