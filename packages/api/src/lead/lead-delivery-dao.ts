import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { leadDeliveries, leads } from "../db/schema.js";

export type QueuedDelivery = typeof leadDeliveries.$inferSelect;

export type LeadDeliveryDao = ReturnType<typeof createLeadDeliveryDao>;

/** The queue of the leads that still have to reach the webhook. A lead takes its delivery with it when it is deleted. */
export function createLeadDeliveryDao(db: Database) {
  return {
    /** Adds a delivery that is due at once. One that the lead has already starts over: due at once, with no attempts. */
    add({ leadId, now }: { leadId: string; now: string }): void {
      db.insert(leadDeliveries)
        .values({ id: crypto.randomUUID(), leadId, nextAttemptAt: now, createdAt: now })
        .onConflictDoUpdate({ target: leadDeliveries.leadId, set: { attempts: 0, nextAttemptAt: now } })
        .run();
    },

    /** Adds a delivery that is due at once for every lead that is pending without one, oldest lead first. */
    addMissing(now: string): void {
      const queued = db.select({ leadId: leadDeliveries.leadId }).from(leadDeliveries);
      db.insert(leadDeliveries)
        .select(
          db
            .select({
              id: sql<string>`lower(hex(randomblob(16)))`.as("id"),
              leadId: leads.id,
              attempts: sql<number>`0`.as("attempts"),
              nextAttemptAt: sql<string>`${now}`.as("next_attempt_at"),
              createdAt: sql<string>`${now}`.as("created_at"),
            })
            .from(leads)
            .where(and(eq(leads.notificationStatus, "pending"), notInArray(leads.id, queued)))
            .orderBy(asc(leads.createdAt)),
        )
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

    deleteAll(): void {
      db.delete(leadDeliveries).run();
    },
  };
}
