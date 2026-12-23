import { eq } from "drizzle-orm";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import { businessInfoSchema, DEMO_BUSINESS_INFO, type BusinessInfo } from "./knowledge-types.js";

const BUSINESS_INFO_KEY = "business_info";

export type BusinessInfoDao = ReturnType<typeof createBusinessInfoDao>;

/** Business info is one JSON value in the settings table. */
export function createBusinessInfoDao(db: Database) {
  return {
    /** The demo business until the merchant saves their own. */
    get(): BusinessInfo {
      const row = db.select().from(settings).where(eq(settings.key, BUSINESS_INFO_KEY)).get();
      return row ? parseStoredJson(businessInfoSchema, row.value, BUSINESS_INFO_KEY) : DEMO_BUSINESS_INFO;
    },

    set(info: BusinessInfo): void {
      const value = JSON.stringify(info);
      db.insert(settings)
        .values({ key: BUSINESS_INFO_KEY, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } })
        .run();
    },
  };
}
