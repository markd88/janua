import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/database.js";
import { settings } from "../db/schema.js";
import { parseStoredJson } from "../db/stored-json.js";
import { DEMO_BUSINESS_INFO, type BusinessInfo } from "./knowledge-types.js";

const BUSINESS_INFO_KEY = "business_info";

const storedBusinessInfoSchema: z.ZodType<BusinessInfo> = z.object({
  business_name: z.string(),
  phone: z.string(),
  email: z.string(),
  address: z.string(),
  store_hours: z.string(),
  services: z.string(),
  custom_fields: z.record(z.string(), z.string()),
});

export type BusinessInfoDao = ReturnType<typeof createBusinessInfoDao>;

/** Business info is one JSON value in the settings table. */
export function createBusinessInfoDao(db: Database) {
  return {
    /** The demo business until the merchant saves their own. */
    get(): BusinessInfo {
      const row = db.select().from(settings).where(eq(settings.key, BUSINESS_INFO_KEY)).get();
      return row ? parseStoredJson(storedBusinessInfoSchema, row.value, BUSINESS_INFO_KEY) : DEMO_BUSINESS_INFO;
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
