import { z } from "zod";
import { businessInfoSchema } from "../knowledge/knowledge-types.js";
import { DEFAULT_LEAD_FORM_RULES, leadFormConfigSchema, leadFormRulesSchema } from "../lead/lead-types.js";

/** What the merchant chooses about the widget. */
export const widgetSettingsSchema = z
  .object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a colour such as #232B3B"),
    position: z.enum(["bottom-right", "bottom-left"]),
    darkMode: z.enum(["auto", "light", "dark"]),
    greeting: z.string().trim().min(1).max(300),
    suggestedQuestions: z
      .array(z.string().trim().min(1).max(80))
      .max(4)
      .refine(
        (questions) => new Set(questions.map((question) => question.toLowerCase())).size === questions.length,
        "Questions must not repeat",
      ),
    leadForm: leadFormRulesSchema,
    showBranding: z.boolean().meta({ description: 'Whether the "Powered by Janua" line is shown.' }),
    showSources: z.boolean().meta({ description: "Whether an answer links the pages it was based on." }),
  })
  .meta({ id: "WidgetSettings" });

export type WidgetSettings = z.infer<typeof widgetSettingsSchema>;

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  color: "#232B3B",
  position: "bottom-right",
  darkMode: "auto",
  greeting: "Hi! How can I help today?",
  suggestedQuestions: [],
  leadForm: DEFAULT_LEAD_FORM_RULES,
  showBranding: true,
  showSources: true,
};

/** What the Admin gets: the title is not a setting, but its preview shows it. */
export const adminWidgetSettingsSchema = z.object({
  settings: widgetSettingsSchema,
  siteName: z.string().meta({ description: "The title of the widget, which follows from the business name." }),
});

export type AdminWidgetSettings = z.infer<typeof adminWidgetSettingsSchema>;

/** The settings as the widget reads them: with the title, and the lead form's labels. */
export const publicWidgetConfigSchema = widgetSettingsSchema
  .extend({ siteName: z.string(), leadForm: leadFormConfigSchema })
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
      version: z.string().meta({ description: "The version of Janua, such as `0.2.0`." }),
      isRelease: z.boolean().meta({
        description:
          "Whether this is a published image. If not, it was built from source, and may differ from that version.",
      }),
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

/** The value in the database. `at` is for whoever reads the row by hand. */
export const widgetFirstSeenSchema = z.object({ origin: z.string(), at: z.iso.datetime() });
