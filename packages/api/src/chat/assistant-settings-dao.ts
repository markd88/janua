import { eq } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";

const ASSISTANT_SETTINGS_KEY = "assistant.settings";

export type AssistantSettingsDao = ReturnType<typeof createAssistantSettingsDao>;

/** The assistant's settings are one JSON value in the settings table. */
export function createAssistantSettingsDao(db: Database) {
  return {
    /** The JSON as it is stored, with only what differs from the defaults. Undefined until something was stored. */
    get(): string | undefined {
      return db.select().from(settings).where(eq(settings.key, ASSISTANT_SETTINGS_KEY)).get()?.value;
    },

    set(json: string): void {
      db.insert(settings)
        .values({ key: ASSISTANT_SETTINGS_KEY, value: json })
        .onConflictDoUpdate({ target: settings.key, set: { value: json } })
        .run();
    },
  };
}
