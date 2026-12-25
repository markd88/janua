import { eq } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";

const DISMISSED_KEY = "setup.dismissed";

export type SetupDao = ReturnType<typeof createSetupDao>;

/** Whether the first steps are hidden is one value in the settings table. */
export function createSetupDao(db: Database) {
  return {
    isDismissed(): boolean {
      return db.select().from(settings).where(eq(settings.key, DISMISSED_KEY)).get()?.value === "true";
    },

    setDismissed(isDismissed: boolean): void {
      const value = String(isDismissed);
      db.insert(settings)
        .values({ key: DISMISSED_KEY, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } })
        .run();
    },
  };
}
