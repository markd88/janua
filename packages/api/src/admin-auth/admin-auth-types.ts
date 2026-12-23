export interface AdminUser {
  username: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSession {
  id: string;
  tokenHash: string;
  username: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
}

export interface AdminAccountSetupResult {
  username: string;
  source: "existing" | "password" | "password-hash" | "default";
}

/** What a request to the Admin API presents, valid or not. */
export interface AdminCredentials {
  sessionToken?: string;
  apiKey?: string;
}
