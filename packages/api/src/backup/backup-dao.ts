import type { Database } from "../db/database.js";

/** 400 KB. Copying them takes about a millisecond, and the server answers others before the next step. */
const PAGES_PER_STEP = 100;

export type BackupDao = ReturnType<typeof createBackupDao>;

export function createBackupDao(db: Database) {
  return {
    /**
     * Copies the whole database into a new file, in steps. What is written to the database meanwhile is in the copy
     * too. Rejects as soon as the signal is aborted.
     */
    async copyTo(path: string, signal: AbortSignal): Promise<void> {
      await db.$client.backup(path, {
        progress: () => {
          signal.throwIfAborted();
          return PAGES_PER_STEP;
        },
      });
    },
  };
}
