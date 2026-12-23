import { eq } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";

export type SettingsDao = ReturnType<typeof createSettingsDao>;

export function createSettingsDao(db: Database) {
  return {
    get(key: string): string | undefined {
      return db.select().from(settings).where(eq(settings.key, key)).get()?.value;
    },

    set(key: string, value: string): void {
      db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
    },
  };
}
