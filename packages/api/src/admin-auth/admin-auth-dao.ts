import { and, eq, gte, lt } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { adminSessions, adminUsers } from "../db/schema.js";
import type { AdminSession, AdminUser } from "./admin-auth-types.js";

export type AdminAuthDao = ReturnType<typeof createAdminAuthDao>;

export function createAdminAuthDao(db: Database) {
  return {
    getUser(username: string): AdminUser | undefined {
      return db.select().from(adminUsers).where(eq(adminUsers.username, username)).get();
    },

    /** Creates the user, or replaces the password of the existing one. */
    upsertUser(user: AdminUser): AdminUser {
      const { passwordHash, updatedAt } = user;
      return db
        .insert(adminUsers)
        .values(user)
        .onConflictDoUpdate({ target: adminUsers.username, set: { passwordHash, updatedAt } })
        .returning()
        .get();
    },

    createSession(session: AdminSession): AdminSession {
      return db.insert(adminSessions).values(session).returning().get();
    },

    /** The session, unless it has expired. */
    getSession(tokenHash: string, now: Date): AdminSession | undefined {
      return db
        .select()
        .from(adminSessions)
        .where(and(eq(adminSessions.tokenHash, tokenHash), gte(adminSessions.expiresAt, now.toISOString())))
        .get();
    },

    touchSession(tokenHash: string, now: Date): void {
      db.update(adminSessions)
        .set({ lastSeenAt: now.toISOString() })
        .where(eq(adminSessions.tokenHash, tokenHash))
        .run();
    },

    deleteSession(tokenHash: string): boolean {
      return db.delete(adminSessions).where(eq(adminSessions.tokenHash, tokenHash)).run().changes > 0;
    },

    deleteAllSessions(): number {
      return db.delete(adminSessions).run().changes;
    },

    deleteExpiredSessions(now: Date): number {
      return db.delete(adminSessions).where(lt(adminSessions.expiresAt, now.toISOString())).run().changes;
    },
  };
}
