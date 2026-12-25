import { eq } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";

const LEAD_NOTIFICATIONS_KEY = "lead.notifications";

export type LeadSettingsDao = ReturnType<typeof createLeadSettingsDao>;

/** Where leads are sent is one JSON value in the settings table. It holds a secret. */
export function createLeadSettingsDao(db: Database) {
  return {
    /** The JSON as it is stored. Undefined until something was stored, which also happens when there is no address. */
    get(): string | undefined {
      return db.select().from(settings).where(eq(settings.key, LEAD_NOTIFICATIONS_KEY)).get()?.value;
    },

    set(json: string): void {
      db.insert(settings)
        .values({ key: LEAD_NOTIFICATIONS_KEY, value: json })
        .onConflictDoUpdate({ target: settings.key, set: { value: json } })
        .run();
    },
  };
}
