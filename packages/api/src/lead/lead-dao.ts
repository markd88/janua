import { and, asc, count, desc, eq, gte, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Page, PaginationInput } from "../common/http/pagination.js";
import { toSearchText } from "../common/text/search-text.js";
import type { Database } from "../db/database.js";
import { leads } from "../db/schema.js";
import type { LeadCounts, LeadFilter, LeadRecord, LeadSort, LeadStatus, NotificationStatus } from "./lead-types.js";

const SAME_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

type LeadRow = typeof leads.$inferSelect;

const SORT_COLUMNS = {
  created_at: leads.createdAt,
  name: searchText(leads.name),
  status: leads.status,
};

/** `toSearchText` in SQL. It is registered in db/database.ts. */
function searchText(column: SQLiteColumn): SQL {
  return sql`search_text(${column})`;
}

function matching({ status, q }: LeadFilter): SQL | undefined {
  return and(status && eq(leads.status, status), q ? holds(q) : undefined);
}

/** `q` as part of the name or a contact detail, whatever the case. Unlike LIKE, instr has no wildcards. */
function holds(q: string): SQL | undefined {
  const text = toSearchText(q);
  return or(
    ...[leads.name, leads.email, leads.phone, leads.company].map(
      (column) => sql`instr(${searchText(column)}, ${text}) > 0`,
    ),
  );
}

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

  function select({ sort = "created_at", order = "desc", ...filter }: LeadFilter & Partial<LeadSort>) {
    const direction = order === "asc" ? asc : desc;
    return (
      db
        .select()
        .from(leads)
        .where(matching(filter))
        // Ties always fall back to the same order, so that pages never repeat or skip a lead.
        .orderBy(direction(SORT_COLUMNS[sort]), desc(leads.createdAt), asc(leads.id))
    );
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

    /** Every lead that matches the filter, newest first. */
    list(filter: LeadFilter = {}): LeadRecord[] {
      return select(filter).all().map(toLeadRecord);
    },

    /** One page of the leads that match the filter, newest first unless sorted otherwise. */
    listPage(query: LeadFilter & Partial<LeadSort>, { page, limit }: PaginationInput): Page<LeadRecord> {
      const rows = select(query)
        .limit(limit)
        .offset((page - 1) * limit)
        .all();
      const total = db.select({ total: count() }).from(leads).where(matching(query)).get()?.total ?? 0;
      return { items: rows.map(toLeadRecord), pagination: { page, limit, total } };
    },

    get(id: string): LeadRecord | undefined {
      const row = db.select().from(leads).where(eq(leads.id, id)).get();
      return row && toLeadRecord(row);
    },

    /** The leads whose delivery to the webhook has not ended, oldest first. */
    listPending(): LeadRecord[] {
      return db
        .select()
        .from(leads)
        .where(eq(leads.notificationStatus, "pending"))
        .orderBy(asc(leads.createdAt), asc(leads.id))
        .all()
        .map(toLeadRecord);
    },

    countByStatus(): LeadCounts {
      const rows = db.select({ status: leads.status, total: count() }).from(leads).groupBy(leads.status).all();
      const totalOf = (status: LeadStatus) => rows.find((row) => row.status === status)?.total ?? 0;
      return { new: totalOf("new"), contacted: totalOf("contacted"), notInterested: totalOf("not_interested") };
    },

    /** False when there is no such lead. The conversation stays. */
    delete(id: string): boolean {
      return db.delete(leads).where(eq(leads.id, id)).run().changes > 0;
    },

    updateStatus(id: string, status: LeadStatus): LeadRecord | undefined {
      const row: LeadRow | undefined = db.update(leads).set({ status }).where(eq(leads.id, id)).returning().get();
      return row && toLeadRecord(row);
    },

    updateNotification(id: string, status: NotificationStatus, error?: string): LeadRecord | undefined {
      const row: LeadRow | undefined = db
        .update(leads)
        .set({ notificationStatus: status, lastNotifyError: error ?? null })
        .where(eq(leads.id, id))
        .returning()
        .get();
      return row && toLeadRecord(row);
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
