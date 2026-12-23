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
