import { asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { leadDeliveries } from "../db/schema.js";

export type QueuedDelivery = typeof leadDeliveries.$inferSelect;

export type LeadDeliveryDao = ReturnType<typeof createLeadDeliveryDao>;

/** The queue of the leads that still have to reach the webhook. A lead takes its delivery with it when it is deleted. */
export function createLeadDeliveryDao(db: Database) {
  return {
    /** Adds a delivery that is due at once. Does nothing when the lead has one already. */
    add({ leadId, now }: { leadId: string; now: string }): void {
      db.insert(leadDeliveries)
        .values({ id: crypto.randomUUID(), leadId, nextAttemptAt: now, createdAt: now })
        .onConflictDoNothing({ target: leadDeliveries.leadId })
        .run();
    },

    /** The delivery that is due first, now or later. Of several due at the same time, the one that was added first. */
    next(): QueuedDelivery | undefined {
      return db
        .select()
        .from(leadDeliveries)
        .orderBy(asc(leadDeliveries.nextAttemptAt), sql`rowid`)
        .limit(1)
        .get();
    },

    has(leadId: string): boolean {
      return !!db.select().from(leadDeliveries).where(eq(leadDeliveries.leadId, leadId)).get();
    },

    reschedule(id: string, changes: Pick<QueuedDelivery, "attempts" | "nextAttemptAt">): void {
      db.update(leadDeliveries).set(changes).where(eq(leadDeliveries.id, id)).run();
    },

    delete(id: string): void {
      db.delete(leadDeliveries).where(eq(leadDeliveries.id, id)).run();
    },

    /** Empties the queue, and returns the ids of the leads that were in it. */
    deleteAll(): string[] {
      const rows = db.delete(leadDeliveries).returning({ leadId: leadDeliveries.leadId }).all();
      return rows.map(({ leadId }) => leadId);
    },
  };
}
