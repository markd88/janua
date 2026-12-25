import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { jobs } from "../db/schema.js";
import type { Job, JobKind } from "./job-types.js";

export type JobDao = ReturnType<typeof createJobDao>;

/** The table of the work that is owed. */
export function createJobDao(db: Database) {
  const isJob = (kind: JobKind, key: string) => and(eq(jobs.kind, kind), eq(jobs.key, key));

  return {
    /** Runs the work in one transaction. What other DAOs write in it belongs to it too. */
    inTransaction<T>(work: () => T): T {
      return db.transaction(work);
    },

    /** Adds a job that is due at once. One that is there already starts over: due at once, with no attempts. */
    putDue(kind: JobKind, key: string, now: string): void {
      db.insert(jobs)
        .values({ kind, key, runAt: now, createdAt: now })
        .onConflictDoUpdate({ target: [jobs.kind, jobs.key], set: { attempts: 0, runAt: now } })
        .run();
    },

    /** Adds a job that is due at once for every key that has none, in the order of the keys. */
    addMissing(kind: JobKind, keys: string[], now: string): void {
      db.transaction((tx) => {
        for (const key of keys) {
          tx.insert(jobs).values({ kind, key, runAt: now, createdAt: now }).onConflictDoNothing().run();
        }
      });
    },

    /** The job of the kind that is due first, now or later. Of several due at the same time, the one added first. */
    next(kind: JobKind): Job | undefined {
      return db
        .select()
        .from(jobs)
        .where(eq(jobs.kind, kind))
        .orderBy(asc(jobs.runAt), sql`rowid`)
        .limit(1)
        .get();
    },

    list(): Job[] {
      return db.select().from(jobs).all();
    },

    has(kind: JobKind, key: string): boolean {
      return !!db.select().from(jobs).where(isJob(kind, key)).get();
    },

    reschedule(kind: JobKind, key: string, changes: Pick<Job, "attempts" | "runAt">): void {
      db.update(jobs).set(changes).where(isJob(kind, key)).run();
    },

    delete(kind: JobKind, key: string): void {
      db.delete(jobs).where(isJob(kind, key)).run();
    },

    deleteAll(kind: JobKind): void {
      db.delete(jobs).where(eq(jobs.kind, kind)).run();
    },
  };
}
