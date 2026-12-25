import { and, asc, count, desc, eq, gte, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Page, PaginationInput } from "../common/http/pagination.js";
import { toSearchText } from "../common/text/search-text.js";
import { isDatabaseRewritten, rewriteDatabase, type Database } from "../db/database.js";
import { leads } from "../db/schema.js";
import type {
  FailedDelivery,
  LeadCounts,
  LeadFilter,
  LeadRecord,
  LeadSort,
  LeadStatus,
  NotificationStatus,
} from "./lead-types.js";

const SAME_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The reasons that Janua writes: an HTTP status, or the code or type of an error. */
const KNOWN_NOTIFY_ERROR = /^Webhook delivery failed: (?:HTTP \d{3}|\w{1,64})$/;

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
    /** Runs the work in one transaction, so that writes to leads and their jobs happen together or not at all. */
    inTransaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /**
     * Updates the visitor's existing lead, or creates one when there is none.
     * An update keeps the id, status, creation time and any contact detail the new submission leaves out. While the
     * lead is pending, it also keeps the error of the last attempt, which stays true until the next one ends. The
     * attempts are counted from 0 again.
     */
    upsert(lead: LeadRecord): { id: string; isUpdate: boolean } {
      const existing = findExisting(lead);
      const pendingError = existing?.notificationStatus === "pending" ? existing.lastNotifyError : null;
      const submitted = {
        conversationId: lead.conversationId,
        name: lead.name,
        email: lead.email || existing?.email || null,
        phone: lead.phone || existing?.phone || null,
        company: lead.company || existing?.company || null,
        message: lead.message,
        notificationStatus: lead.notificationStatus,
        lastNotifyError: lead.lastNotifyError ?? pendingError,
        notifyAttempts: 0,
        lastNotifyAt: null,
      };
      if (existing) {
        db.update(leads).set(submitted).where(eq(leads.id, existing.id)).run();
        return { id: existing.id, isUpdate: true };
      }

      const { id, source, status, createdAt } = lead;
      db.insert(leads)
        .values({ id, source, status, createdAt, ...submitted })
        .run();
      return { id, isUpdate: false };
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

    /** For a change without an attempt. */
    updateNotification(id: string, status: NotificationStatus, error?: string): LeadRecord | undefined {
      const row: LeadRow | undefined = db
        .update(leads)
        .set({ notificationStatus: status, lastNotifyError: error ?? null })
        .where(eq(leads.id, id))
        .returning()
        .get();
      return row && toLeadRecord(row);
    },

    /** Stores the result of an attempt, which ended at `at`, and counts it. A count that is not known stays so. */
    recordAttempt(
      id: string,
      { status, error, at }: { status: NotificationStatus; error?: string; at: string },
    ): LeadRecord | undefined {
      const row: LeadRow | undefined = db
        .update(leads)
        .set({
          notificationStatus: status,
          lastNotifyError: error ?? null,
          notifyAttempts: sql`${leads.notifyAttempts} + 1`,
          lastNotifyAt: at,
        })
        .where(eq(leads.id, id))
        .returning()
        .get();
      return row && toLeadRecord(row);
    },

    /** One page of the leads whose delivery has finally failed: the last attempt first, those without a time last. */
    listFailedDeliveries({ page, limit }: PaginationInput): Page<FailedDelivery> {
      const isFailed = eq(leads.notificationStatus, "failed");
      const items = db
        .select({
          leadId: leads.id,
          name: leads.name,
          error: leads.lastNotifyError,
          attempts: leads.notifyAttempts,
          lastAttemptAt: leads.lastNotifyAt,
          createdAt: leads.createdAt,
        })
        .from(leads)
        .where(isFailed)
        // In a descending order, SQLite puts null last.
        .orderBy(desc(leads.lastNotifyAt), desc(leads.createdAt), asc(leads.id))
        .limit(limit)
        .offset((page - 1) * limit)
        .all()
        .map((row) => ({ ...row, error: toKnownReason(row.error) }));
      const total = db.select({ total: count() }).from(leads).where(isFailed).get()?.total ?? 0;
      return { items, pagination: { page, limit, total } };
    },

    /** The leads whose notification is still owed, oldest first. */
    listPendingIds(): string[] {
      return db
        .select({ id: leads.id })
        .from(leads)
        .where(eq(leads.notificationStatus, "pending"))
        .orderBy(asc(leads.createdAt))
        .all()
        .map(({ id }) => id);
    },

    /** For when no webhook is configured any more: no lead stays pending. */
    giveUpPendingNotifications(): void {
      db.update(leads)
        .set({ notificationStatus: "not_configured", lastNotifyError: null })
        .where(eq(leads.notificationStatus, "pending"))
        .run();
    },

    /**
     * Empties every reason that Janua does not write today, and says how many there were. The rest stays as it is.
     * Their text can still be in the file: see `eraseLeftovers`.
     */
    removeUnknownReasons(): number {
      return db.transaction(() => {
        const unknown = db
          .select({ id: leads.id, error: leads.lastNotifyError })
          .from(leads)
          .where(isNotNull(leads.lastNotifyError))
          .all()
          .filter(({ error }) => !isKnownReason(error));
        for (const { id } of unknown) db.update(leads).set({ lastNotifyError: null }).where(eq(leads.id, id)).run();
        return unknown.length;
      });
    },

    /** Whether `eraseLeftovers` has succeeded on this database, or was never needed. */
    hasErasedLeftovers(): boolean {
      return isDatabaseRewritten(db);
    },

    /**
     * Leaves nothing in the database file of what was deleted or replaced, and notes that it is done. Throws if it
     * fails. Only for the start: it takes a while.
     */
    eraseLeftovers(): void {
      rewriteDatabase(db);
    },
  };
}

/** Very early versions stored the message of the error, which can quote the address. */
function isKnownReason(error: string | null): error is string {
  return error !== null && KNOWN_NOTIFY_ERROR.test(error);
}

/** Every reader of the column uses this, also after `removeUnknownReasons`: a program can write to the database. */
function toKnownReason(error: string | null): string {
  return isKnownReason(error) ? error : "The reason is not known";
}

/** Without the attempts, which are not part of the lead for the API, the export and the webhook. */
function toLeadRecord(row: LeadRow): LeadRecord {
  return {
    id: row.id,
    conversationId: row.conversationId,
    name: row.name,
    email: row.email ?? undefined,
    phone: row.phone ?? undefined,
    company: row.company ?? undefined,
    message: row.message,
    source: row.source,
    status: row.status,
    notificationStatus: row.notificationStatus,
    lastNotifyError: row.lastNotifyError ? toKnownReason(row.lastNotifyError) : undefined,
    createdAt: row.createdAt,
  };
}
