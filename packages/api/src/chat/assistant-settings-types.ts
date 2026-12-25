import { z } from "zod";
import {
  DEFAULT_PROMPTS,
  findPlaceholders,
  findUnopenedPlaceholder,
  hasUnclosedPlaceholder,
  PROMPT_PLACEHOLDERS,
  REQUIRED_PLACEHOLDERS,
  type PromptName,
} from "./prompt-templates.js";

/** How many unknown placeholders an error names. */
const MAX_NAMED_PLACEHOLDERS = 5;

function promptSchema(name: PromptName, description: string) {
  const required = REQUIRED_PLACEHOLDERS[name];
  return (
    z
      .string()
      .trim()
      .min(1)
      // Ends the check, so that the placeholders of a text of any length are not looked at.
      .max(4_000, { abort: true })
      .superRefine((prompt, context) => {
        const addIssue = (message: string) => context.addIssue({ code: "custom", message });
        const used = findPlaceholders(prompt);
        if (required && !used.includes(required)) {
          addIssue(`Keep {{${required}}} in this prompt`);
        }
        const unknown = used.filter((placeholder) => !PROMPT_PLACEHOLDERS.some((known) => known === placeholder));
        for (const placeholder of unknown.slice(0, MAX_NAMED_PLACEHOLDERS)) {
          addIssue(`Unknown placeholder {{${placeholder}}}`);
        }
        if (unknown.length > MAX_NAMED_PLACEHOLDERS) {
          addIssue(`${unknown.length - MAX_NAMED_PLACEHOLDERS} more placeholders are unknown`);
        }
        if (hasUnclosedPlaceholder(prompt)) {
          addIssue(
            "A {{ does not open a placeholder. Write one like {{business_name}}, and put a space between two braces that " +
              "are only text",
          );
        }
        const unopened = findUnopenedPlaceholder(prompt);
        if (unopened) {
          addIssue(
            `The }} after ${unopened} closes no placeholder. Write {{${unopened}}}, or put a space between two braces ` +
              "that are only text",
          );
        }
      })
      .meta({ description })
  );
}

/** What the merchant chooses about how the assistant behaves. */
export const assistantSettingsSchema = z
  .strictObject({
    prompts: z
      .strictObject({
        system: promptSchema("system", "Who the assistant is, its tone and the length of its answers."),
        knowledgeInjection: promptSchema(
          "knowledgeInjection",
          "Brings in what Janua knows. Must contain `{{knowledge_context}}`.",
        ),
        antiHallucination: promptSchema("antiHallucination", "What the assistant must not invent."),
        leadCapture: promptSchema("leadCapture", "When to ask for contact details."),
        handoff: promptSchema("handoff", "What to say when a person has to help."),
      })
      .meta({
        description:
          "Joined in this order into one system prompt. Each may use " +
          `${PROMPT_PLACEHOLDERS.map((name) => `\`{{${name}}}\``).join(", ")}; any other placeholder is refused.`,
      }),
    triggerWords: z
      .array(z.string().trim().min(1).max(80))
      .max(50)
      .refine(
        (words) => new Set(words.map((word) => word.toLowerCase())).size === words.length,
        "Words must not repeat",
      )
      .meta({
        description:
          "A message that contains one of them, ignoring case, brings up the lead form. If there is none, only the " +
          "model decides.",
      }),
    dailyAnswerLimit: z
      .number()
      .int()
      .min(1)
      .max(1_000_000)
      .nullable()
      .meta({
        description:
          "How many messages are answered on a day, in UTC. After that, the chat asks for contact details instead. " +
          "`null` is no limit.",
      }),
  })
  .meta({ id: "AssistantSettings" });

export type AssistantSettings = z.infer<typeof assistantSettingsSchema>;

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  prompts: DEFAULT_PROMPTS,
  triggerWords: ["talk to someone", "get a quote", "interested", "contact me", "book", "appointment", "pricing"],
  dailyAnswerLimit: 500,
};

export const assistantSettingsAnswerSchema = z
  .object({
    settings: assistantSettingsSchema,
    defaults: assistantSettingsSchema,
    answersToday: z.number().int().meta({ description: "What counts towards `dailyAnswerLimit` so far." }),
  })
  .meta({
    id: "AssistantSettingsAnswer",
    description: "`defaults` is what each setting is until the merchant changes it.",
  });

export type AssistantSettingsAnswer = z.infer<typeof assistantSettingsAnswerSchema>;
