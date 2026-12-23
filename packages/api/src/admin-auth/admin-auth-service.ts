import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DEFAULT_ADMIN_KEY, type AppConfig } from "../common/config/config-types.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import type { AdminAuthDao } from "./admin-auth-dao.js";
import type { AdminAccountSetupResult, AdminCredentials } from "./admin-auth-types.js";
import { hashPassword, hashSessionToken, verifyPassword } from "./password-util.js";

const ADMIN_USERNAME = "admin";
const MIN_API_KEY_LENGTH = 16;
const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type AdminAuthService = ReturnType<typeof createAdminAuthService>;

export function createAdminAuthService({ adminAuthDao, config }: { adminAuthDao: AdminAuthDao; config: AppConfig }) {
  const findSession = (token: string | undefined, now: Date) =>
    token ? adminAuthDao.getSession(hashSessionToken(token), now) : undefined;
  const adminApiKeyDigest = config.admin.apiKey === undefined ? undefined : digest(config.admin.apiKey);
  // Digests have the same length whatever was sent, so the time this takes tells nothing about the key.
  const isAdminApiKey = (apiKey: string | undefined) =>
    adminApiKeyDigest !== undefined && apiKey !== undefined && timingSafeEqual(digest(apiKey), adminApiKeyDigest);

  return {
    /**
     * Applies the configured password, or sets the default one if there is no account yet.
     * Ends every session if this changes the password.
     */
    ensureAccount(): AdminAccountSetupResult {
      const username = ADMIN_USERNAME;
      const { password, passwordHash } = config.admin;
      const now = new Date().toISOString();
      const current = adminAuthDao.getUser(username);
      const save = (hash: string) => {
        // First, so that a failure in between cannot leave old sessions valid next to the new password.
        adminAuthDao.deleteAllSessions();
        adminAuthDao.upsertUser({ username, passwordHash: hash, createdAt: now, updatedAt: now });
      };

      if (passwordHash) {
        if (current?.passwordHash !== passwordHash) save(passwordHash);
        return { username, source: "password-hash" };
      }
      if (password) {
        if (!current || !verifyPassword(password, current.passwordHash)) save(hashPassword(password));
        return { username, source: "password" };
      }
      if (current) return { username, source: "existing" };

      save(hashPassword(DEFAULT_ADMIN_KEY));
      return { username, source: "default" };
    },

    /** Whether the password in effect or the configured API key is the publicly known default. */
    usingDefaultCredentials(): boolean {
      const user = adminAuthDao.getUser(ADMIN_USERNAME);
      return (
        config.admin.apiKey === DEFAULT_ADMIN_KEY ||
        (user !== undefined && verifyPassword(DEFAULT_ADMIN_KEY, user.passwordHash))
      );
    },

    /** Whether the configured API key is so short that guessing it is realistic despite the rate limits. */
    hasShortApiKey(): boolean {
      return config.admin.apiKey !== undefined && config.admin.apiKey.length < MIN_API_KEY_LENGTH;
    },

    /** Starts a session. Throws UnauthorizedError (AUTH_INVALID) for a wrong password. */
    login(password: string, now = new Date()): { token: string; expiresAt: string } {
      const user = adminAuthDao.getUser(ADMIN_USERNAME);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw new UnauthorizedError("AUTH_INVALID", "Invalid admin password");
      }

      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now.getTime() + ADMIN_SESSION_TTL_MS).toISOString();
      adminAuthDao.createSession({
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
      if (token) adminAuthDao.deleteSession(hashSessionToken(token));
    },

    /** Accepts a live session or the Admin API key. */
    authenticate({ sessionToken, apiKey }: AdminCredentials, now = new Date()): { username: string } | undefined {
      const session = findSession(sessionToken, now);
      if (session) {
        adminAuthDao.touchSession(session.tokenHash, now);
        return { username: session.username };
      }
      return isAdminApiKey(apiKey) ? { username: ADMIN_USERNAME } : undefined;
    },

    /** Which credential `authenticate` would accept. Changes nothing, so it does not count as using the session. */
    identifyCredential(
      { sessionToken, apiKey }: AdminCredentials,
      now = new Date(),
    ): "session" | "api-key" | undefined {
      if (findSession(sessionToken, now)) return "session";
      return isAdminApiKey(apiKey) ? "api-key" : undefined;
    },

    cleanupExpiredSessions(now: Date): number {
      return adminAuthDao.deleteExpiredSessions(now);
    },
  };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
