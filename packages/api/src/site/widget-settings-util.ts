import { leadFormRulesSchema } from "../lead/lead-types.js";
import { DEFAULT_WIDGET_SETTINGS, widgetSettingsSchema, type WidgetSettings } from "./site-types.js";

export interface StoredWidgetSettings {
  settings: WidgetSettings;
  /** Why the stored value was not taken as it is. */
  error?: Error;
  /** The fields that got their default, when the value could be read at all. */
  invalidFields?: string[];
}

/** Reads the stored JSON, keeping every field that is good. It does not throw. */
export function readStoredWidgetSettings(json: string | undefined): StoredWidgetSettings {
  if (json === undefined) return { settings: DEFAULT_WIDGET_SETTINGS };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    return { settings: DEFAULT_WIDGET_SETTINGS, error: error as Error };
  }
  const parsed = widgetSettingsSchema.safeParse(value);
  if (parsed.success) return { settings: parsed.data };

  const invalidFields: string[] = [];
  const stored = asRecord(value);
  const settings = Object.fromEntries(
    Object.entries(widgetSettingsSchema.shape).map(([key, schema]) => {
      const fallback = DEFAULT_WIDGET_SETTINGS[key as keyof WidgetSettings];
      if (key === "leadForm") return [key, readLeadForm(stored[key], invalidFields)];
      const field = schema.safeParse(stored[key]);
      if (!field.success) invalidFields.push(key);
      return [key, field.success ? field.data : fallback];
    }),
  ) as WidgetSettings;
  return { settings, error: parsed.error, invalidFields };
}

/** Field by field too, unless the good fields break a rule together with the defaults. */
function readLeadForm(value: unknown, invalidFields: string[]): WidgetSettings["leadForm"] {
  const stored = asRecord(value);
  const defaults = DEFAULT_WIDGET_SETTINGS.leadForm;
  const form = { ...defaults };
  for (const key of ["email", "phone", "company"] as const) {
    const field = leadFormRulesSchema.shape[key].safeParse(stored[key]);
    if (field.success) form[key] = field.data;
    else invalidFields.push(`leadForm.${key}`);
  }
  if (leadFormRulesSchema.safeParse(form).success) return form;
  invalidFields.push("leadForm");
  return defaults;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
