import type { WidgetSettings } from "../../lib/api.js";
import { z } from "../../lib/zod.js";

export const MAX_QUESTIONS = 4;

const COLOR = /^#[0-9a-fA-F]{6}$/;

const fieldRuleSchema = z.object({ enabled: z.boolean(), required: z.boolean() });

/** What the server has to send. Saving sends everything back, so a missing field would be lost. */
export const storedSettingsSchema = z.object({
  color: z.string(),
  position: z.enum(["bottom-right", "bottom-left"]),
  darkMode: z.enum(["auto", "light", "dark"]),
  greeting: z.string(),
  suggestedQuestions: z.array(z.string()),
  leadForm: z.object({ email: fieldRuleSchema, phone: fieldRuleSchema, company: fieldRuleSchema }),
  showBranding: z.boolean(),
  showSources: z.boolean(),
});

const askedFieldRuleSchema = fieldRuleSchema.refine(({ enabled, required }) => enabled || !required, {
  message: "A field that is not asked cannot be required",
  path: ["required"],
});

/** The server's rules, so that each message stands under its field. */
export const widgetSettingsFormSchema = storedSettingsSchema.extend({
  color: z.string().regex(COLOR, "Enter a colour such as #232B3B"),
  greeting: z.string().trim().min(1, "Enter a greeting").max(300, "The greeting can be at most 300 characters"),
  // Objects, because the form library keeps lists of nothing else.
  suggestedQuestions: z
    .array(
      z.object({
        text: z
          .string()
          .trim()
          .min(1, "Enter a question or remove it")
          .max(80, "A question can be at most 80 characters"),
      }),
    )
    .max(MAX_QUESTIONS)
    .refine(
      // Empty ones have a message of their own.
      (questions) => {
        const texts = questions.map(({ text }) => text.toLowerCase()).filter(Boolean);
        return new Set(texts).size === texts.length;
      },
      "Two questions are the same",
    ),
  leadForm: z
    .object({ email: askedFieldRuleSchema, phone: askedFieldRuleSchema, company: askedFieldRuleSchema })
    .refine(
      ({ email, phone }) => email.enabled || phone.enabled,
      "Ask for an email or a phone number, so that you can reach the visitor",
    ),
});

export type WidgetSettingsFormValues = z.infer<typeof widgetSettingsFormSchema>;

export function isColor(text: string): boolean {
  return COLOR.test(text);
}

export function toFormValues(settings: WidgetSettings): WidgetSettingsFormValues {
  return { ...settings, suggestedQuestions: settings.suggestedQuestions.map((text) => ({ text })) };
}

/** A copy that shares nothing with `values`, which the form library changes in place. */
export function toSettings(values: WidgetSettingsFormValues): WidgetSettings {
  return structuredClone({ ...values, suggestedQuestions: values.suggestedQuestions.map(({ text }) => text) });
}
