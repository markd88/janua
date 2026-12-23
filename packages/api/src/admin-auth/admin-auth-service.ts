import { randomBytes, randomUUID } from "node:crypto";
import { DEFAULT_ADMIN_KEY, type AppConfig } from "../common/config/config-types.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import type { JanuaStore } from "../db/store.js";
import type { AdminAccountSetupResult } from "./admin-auth-types.js";
import { hashPassword, hashSessionToken, verifyPassword } from "./password-util.js";

const ADMIN_USERNAME = "admin";
const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type AdminAuthService = ReturnType<typeof createAdminAuthService>;

export function createAdminAuthService({ store, config }: { store: JanuaStore; config: AppConfig }) {
  return {
    /** Applies the configured password, or sets the default one if there is no account yet. */
    ensureAccount(): AdminAccountSetupResult {
      const username = ADMIN_USERNAME;
      const { password, passwordHash } = config.admin;
      const now = new Date().toISOString();
      const save = (hash: string) =>
        store.upsertAdminUser({ username, passwordHash: hash, createdAt: now, updatedAt: now });

      if (passwordHash) {
        save(passwordHash);
        return { username, source: "password-hash" };
      }
      if (password) {
        save(hashPassword(password));
        return { username, source: "password" };
      }
      if (store.getAdminUser(username)) return { username, source: "existing" };

      save(hashPassword(DEFAULT_ADMIN_KEY));
      return { username, source: "default" };
    },

    /** Starts a session. Throws UnauthorizedError (AUTH_INVALID) for a wrong password. */
    login(password: string, now = new Date()): { token: string; expiresAt: string } {
      const user = store.getAdminUser(ADMIN_USERNAME);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw new UnauthorizedError("AUTH_INVALID", "Invalid admin password");
      }

      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now.getTime() + ADMIN_SESSION_TTL_MS).toISOString();
      store.createAdminSession({
        id: randomUUID(),
        tokenHash: hashSessionToken(token),
        username: ADMIN_USERNAME,
        createdAt: now.toISOString(),
        expiresAt,
        lastSeenAt: now.toISOString(),
      });
      return { token, expiresAt };
    },

    logout(token: string | undefined): void {
      if (token) store.deleteAdminSession(hashSessionToken(token));
    },

    /** Accepts a live session or the Admin API key. */
    authenticate(
      { sessionToken, apiKey }: { sessionToken?: string; apiKey?: string },
      now = new Date(),
    ): { username: string } | undefined {
      if (sessionToken) {
        const tokenHash = hashSessionToken(sessionToken);
        const session = store.getAdminSession(tokenHash, now);
        if (session) {
          store.touchAdminSession(tokenHash, now);
          return { username: session.username };
        }
      }
      return apiKey === config.admin.apiKey ? { username: ADMIN_USERNAME } : undefined;
    },

    cleanupExpiredSessions(now: Date): number {
      return store.cleanupExpiredAdminSessions(now);
    },
  };
}
