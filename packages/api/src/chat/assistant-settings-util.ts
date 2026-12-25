import { z } from "zod";
import {
  assistantSettingsSchema,
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantSettings,
} from "./assistant-settings-types.js";
import { PROMPT_NAMES, type Prompts } from "./prompt-templates.js";

export interface StoredAssistantSettings {
  settings: AssistantSettings;
  /** Why the stored value was not taken as it is. */
  error?: unknown;
  /** The fields that got their default because they are broken, when the value could be read at all. */
  invalidFields?: string[];
}

const recordSchema = z.record(z.string(), z.unknown());

/** Reads the stored JSON, with the default for every field that is missing or broken. It does not throw. */
export function readStoredAssistantSettings(json: string | undefined): StoredAssistantSettings {
  if (json === undefined) return { settings: DEFAULT_ASSISTANT_SETTINGS };
  let stored: Record<string, unknown>;
  try {
    stored = recordSchema.parse(JSON.parse(json));
  } catch (error) {
    return { settings: DEFAULT_ASSISTANT_SETTINGS, error };
  }

  let error: unknown;
  const invalidFields: string[] = [];
  function readField<T>(name: string, schema: z.ZodType<T>, value: unknown, fallback: T): T {
    if (value === undefined) return fallback;
    const field = schema.safeParse(value);
    if (field.success) return field.data;
    error ??= field.error;
    invalidFields.push(name);
    return fallback;
  }

  const {
    prompts: promptsSchema,
    triggerWords: triggerWordsSchema,
    dailyAnswerLimit: limitSchema,
  } = assistantSettingsSchema.shape;
  const defaults = DEFAULT_ASSISTANT_SETTINGS;
  const storedPrompts = readField("prompts", recordSchema, stored.prompts, {});
  const prompts = Object.fromEntries(
    PROMPT_NAMES.map((name) => [
      name,
      readField(`prompts.${name}`, promptsSchema.shape[name], storedPrompts[name], defaults.prompts[name]),
    ]),
  ) as Prompts;
  const triggerWords = readField("triggerWords", triggerWordsSchema, stored.triggerWords, defaults.triggerWords);
  const dailyAnswerLimit = readField(
    "dailyAnswerLimit",
    limitSchema,
    stored.dailyAnswerLimit,
    defaults.dailyAnswerLimit,
  );
  const settings = { prompts, triggerWords, dailyAnswerLimit };
  return { settings, ...(error !== undefined && { error, invalidFields }) };
}

/** What is stored: only what differs, so that a better default of a later version reaches everything else. */
export function toOverrides({ prompts, triggerWords, dailyAnswerLimit }: AssistantSettings): object {
  const defaults = DEFAULT_ASSISTANT_SETTINGS;
  const changedPrompts = PROMPT_NAMES.filter((name) => prompts[name] !== defaults.prompts[name]);
  const hasOwnWords = JSON.stringify(triggerWords) !== JSON.stringify(defaults.triggerWords);
  return {
    ...(changedPrompts.length > 0 && {
      prompts: Object.fromEntries(changedPrompts.map((name) => [name, prompts[name]])),
    }),
    ...(hasOwnWords && { triggerWords }),
    ...(dailyAnswerLimit !== defaults.dailyAnswerLimit && { dailyAnswerLimit }),
  };
}
