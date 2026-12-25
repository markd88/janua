import type { AssistantSettings, AssistantSettingsAnswer } from "../../lib/api.js";
import { unreadableResponseError } from "../../lib/api-error.js";
import { z } from "../../lib/zod.js";

export const MAX_WORDS = 50;

export const PLACEHOLDERS = ["business_name", "business_info_json", "knowledge_context", "user_message"];

const MAX_LIMIT = 1_000_000;

/** Digits, also with commas between the thousands, as the page writes numbers. */
const WHOLE_NUMBER = /^(\d+|\d{1,3}(,\d{3})+)$/;

export type PromptName = keyof AssistantSettings["prompts"];

/** What the server has to send. Saving sends everything back, so a missing field would be lost. */
export const storedAssistantSettingsSchema = z.object({
  prompts: z.object({
    system: z.string(),
    knowledgeInjection: z.string(),
    antiHallucination: z.string(),
    leadCapture: z.string(),
    handoff: z.string(),
  }),
  triggerWords: z.array(z.string()),
  dailyAnswerLimit: z.number().nullable(),
});

const answerSchema = z.object({
  settings: storedAssistantSettingsSchema,
  defaults: storedAssistantSettingsSchema,
  answersToday: z.number(),
});

/** Throws when the answer lacks something that the form needs. */
export function readAssistantSettingsAnswer(answer: AssistantSettingsAnswer): AssistantSettingsAnswer {
  if (!answerSchema.safeParse(answer).success) throw unreadableResponseError();
  return answer;
}

// As in the API: anything but braces, so that a misspelled name is found too.
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const UNOPENED_PLACEHOLDER = new RegExp(`\\b(${PLACEHOLDERS.join("|")})\\s*\\}\\}`);

function promptSchema(required?: string) {
  return z
    .string()
    .trim()
    .min(1, "Enter a text, or reset it to the default")
    .max(4_000, { message: "A prompt can be at most 4,000 characters", abort: true })
    .superRefine((prompt, context) => {
      const addIssue = (message: string) => context.addIssue({ code: "custom", message });
      const used = [...prompt.matchAll(PLACEHOLDER)].map(([, name]) => name.trim());
      // The field shows only the first message.
      if (prompt && required && !used.includes(required)) addIssue(`Keep {{${required}}} in this prompt`);
      const unknown = used.find((name) => !PLACEHOLDERS.includes(name));
      if (unknown !== undefined) addIssue(`Unknown placeholder {{${unknown}}}`);
      const rest = prompt.replace(PLACEHOLDER, ".");
      if (rest.includes("{{")) {
        addIssue(
          "A {{ does not open a placeholder. Write one like {{business_name}}, and put a space between two braces that " +
            "are only text",
        );
      }
      const unopened = UNOPENED_PLACEHOLDER.exec(rest)?.[1];
      if (unopened) {
        addIssue(
          `The }} after ${unopened} closes no placeholder. Write {{${unopened}}}, or put a space between two braces ` +
            "that are only text",
        );
      }
    });
}

/** The server's rules, so that each message stands under its field. */
export const assistantSettingsFormSchema = z.object({
  prompts: z.object({
    system: promptSchema(),
    knowledgeInjection: promptSchema("knowledge_context"),
    antiHallucination: promptSchema(),
    leadCapture: promptSchema(),
    handoff: promptSchema(),
  }),
  // Objects, because the form library keeps lists of nothing else.
  triggerWords: z
    .array(
      z.object({
        text: z.string().trim().min(1, "Enter a word or remove it").max(80, "A word can be at most 80 characters"),
      }),
    )
    .max(MAX_WORDS)
    .superRefine((words, context) => {
      const texts = words.map(({ text }) => text.toLowerCase());
      const repeated = texts.findIndex((text, index) => text && texts.indexOf(text) < index);
      // At the second of the two, so that it gets the focus.
      if (repeated >= 0)
        context.addIssue({ code: "custom", message: "Two words are the same", path: [repeated, "text"] });
    }),
  // Text, so that nothing can stand for no limit.
  dailyAnswerLimit: z
    .string()
    .trim()
    .refine(
      (limit) => limit === "" || (WHOLE_NUMBER.test(limit) && toNumber(limit) >= 1 && toNumber(limit) <= MAX_LIMIT),
      "Enter a whole number from 1 to 1,000,000, or nothing for no limit",
    ),
});

export type AssistantSettingsFormValues = z.infer<typeof assistantSettingsFormSchema>;

export function toFormValues({
  prompts,
  triggerWords,
  dailyAnswerLimit,
}: AssistantSettings): AssistantSettingsFormValues {
  return {
    prompts: { ...prompts },
    triggerWords: triggerWords.map((text) => ({ text })),
    dailyAnswerLimit: dailyAnswerLimit === null ? "" : String(dailyAnswerLimit),
  };
}

/** Takes values that were checked. */
export function toSettings({
  prompts,
  triggerWords,
  dailyAnswerLimit,
}: AssistantSettingsFormValues): AssistantSettings {
  return {
    prompts,
    triggerWords: triggerWords.map(({ text }) => text),
    dailyAnswerLimit: dailyAnswerLimit === "" ? null : toNumber(dailyAnswerLimit),
  };
}

function toNumber(text: string): number {
  return Number(text.replaceAll(",", ""));
}

type FieldName = `prompts.${PromptName}` | "triggerWords" | `triggerWords.${number}.text` | "dailyAnswerLimit";

/** Which fields a refusal of the server is about. It lists them as `prompts.system: reason; triggerWords.1: reason`. */
export function readRefusedFields(message: string): { name: FieldName; reason: string }[] {
  return message.split("; ").flatMap((part) => {
    const [, path, reason] = /^([\w.]+): (.+)$/s.exec(part) ?? [];
    const word = /^triggerWords\.(\d+)$/.exec(path ?? "")?.[1];
    if (word) return [{ name: `triggerWords.${Number(word)}.text` as const, reason }];
    const isPrompt =
      path?.startsWith("prompts.") &&
      path.slice("prompts.".length) in storedAssistantSettingsSchema.shape.prompts.shape;
    return isPrompt || path === "triggerWords" || path === "dailyAnswerLimit"
      ? [{ name: path as FieldName, reason }]
      : [];
  });
}
