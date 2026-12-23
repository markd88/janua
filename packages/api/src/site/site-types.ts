import { z } from "zod";
import { businessInfoSchema } from "../knowledge/knowledge-types.js";
import { leadFormConfigSchema } from "../lead/lead-types.js";

export const publicWidgetConfigSchema = z
  .object({
    color: z.string(),
    position: z.enum(["bottom-right", "bottom-left"]),
    greeting: z.string(),
    avatarUrl: z.string(),
    darkMode: z.enum(["auto", "light", "dark"]),
    siteName: z.string(),
    leadForm: leadFormConfigSchema,
  })
  .meta({ id: "WidgetConfig" });

export type PublicWidgetConfig = z.infer<typeof publicWidgetConfigSchema>;

export const siteSettingsSchema = z
  .object({
    baseUrl: z.string(),
    widgetScriptUrl: z.string(),
    embedCode: z.string().meta({ description: "The script tag that adds the widget to a website." }),
  })
  .meta({ id: "SiteSettings" });

export type SiteSettings = z.infer<typeof siteSettingsSchema>;

export const adminSettingsSchema = z
  .object({
    businessInfo: businessInfoSchema,
    site: siteSettingsSchema,
    runtime: z.object({
      nodeEnv: z.enum(["production", "development"]),
      publicBaseUrl: z.string(),
      databaseConfigured: z.boolean(),
      rateLimitEnabled: z.boolean(),
      trustProxy: z.boolean(),
      securityHeadersEnabled: z.boolean(),
      conversationCleanupEnabled: z.boolean(),
    }),
    secrets: z.object({}).meta({ description: "Always empty: secrets are never returned." }),
  })
  .meta({ id: "AdminSettings" });

export type AdminSettings = z.infer<typeof adminSettingsSchema>;
