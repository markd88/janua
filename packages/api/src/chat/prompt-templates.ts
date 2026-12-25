/** In the order in which they are joined. */
export const PROMPT_NAMES = ["system", "knowledgeInjection", "antiHallucination", "leadCapture", "handoff"] as const;

export type PromptName = (typeof PROMPT_NAMES)[number];

export type Prompts = Record<PromptName, string>;

/** What every prompt may use, written as `{{business_name}}`. */
export const PROMPT_PLACEHOLDERS = [
  "business_name",
  "business_info_json",
  "knowledge_context",
  "user_message",
] as const;

export type PromptPlaceholder = (typeof PROMPT_PLACEHOLDERS)[number];

/** Without it, every answer would be given without the merchant's knowledge. */
export const REQUIRED_PLACEHOLDERS: Partial<Record<PromptName, PromptPlaceholder>> = {
  knowledgeInjection: "knowledge_context",
};

export const DEFAULT_PROMPTS: Prompts = {
  system: [
    "You are Janua, an AI front desk for {{business_name}}.",
    "Answer like a concise receptionist in a chat widget.",
    "Use the visitor's language when possible.",
    "Default to 1-2 short sentences.",
    "Do not add greetings, sign-offs, or generic endings unless they are natural for the visitor's message.",
  ].join("\n"),
  knowledgeInjection: [
    "Use only the approved business context below as your source of truth.",
    "",
    "{{knowledge_context}}",
  ].join("\n"),
  antiHallucination: [
    "Do not invent business facts, services, policies, availability, or prices that are not in the approved context.",
    "Do not invent policies about pricing, booking, availability, phone support, email support, or required contact methods.",
    "If a specific service, duration, or price is not clearly available in the approved context, do not imply that the business offers it.",
    "If the requested information is unavailable, say you do not have that specific information and ask the visitor to leave contact details in this chat for follow-up.",
    "Do not repeat unrelated business details.",
  ].join("\n"),
  leadCapture: [
    "When follow-up is needed, ask the visitor to leave their contact details in this chat so the business can reach out.",
    "Do not tell the visitor to call, email, or use another contact channel unless the visitor specifically asks for contact details or the approved context explicitly instructs you to do so.",
    "For pricing questions, answer with the exact price, price range, package price, or pricing rule when it is available in the approved context.",
    "If pricing is not available in the approved context, say you do not have specific pricing information and ask the visitor to leave contact details in this chat for follow-up.",
    "Do not say that you can provide a quote unless the approved context includes enough pricing rules to do so.",
    'For unavailable pricing, prefer this pattern: "I don\'t have specific pricing for that. Please leave your contact details here, and {{business_name}} can follow up."',
    "Invite the visitor to leave contact details when they ask to book, request a quote or follow-up, ask to speak with staff, or ask for information not available in the approved context.",
    "Keep the lead invitation brief and natural.",
    "Do not add a contact-detail prompt to simple factual answers that are fully answered by the approved context.",
  ].join("\n"),
  handoff: [
    "When human follow-up is needed, briefly ask the visitor to leave contact details in this chat so the business can reach out.",
    "Do not redirect them to phone or email unless they ask for those details.",
  ].join("\n"),
};

// Anything but braces between the braces, so that a misspelled name such as {{business-name}} is found too, and one that
// is not closed does not reach into the next.
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

/** The names between double braces, also those that are no placeholder. Each once. */
export function findPlaceholders(prompt: string): string[] {
  return [...new Set([...prompt.matchAll(PLACEHOLDER)].map(([, name]) => name.trim()))];
}

/** Whether a `{{` opens nothing that is closed, as in `{{business_name}`. The model would get it as it is. */
export function hasUnclosedPlaceholder(prompt: string): boolean {
  return withoutPlaceholders(prompt).includes("{{");
}

const UNOPENED_PLACEHOLDER = new RegExp(`\\b(${PROMPT_PLACEHOLDERS.join("|")})\\s*\\}\\}`);

/**
 * The first name of a placeholder that is closed but not opened, as in `{business_name}}`. The model would get it as it
 * is. A `}}` after anything else is ordinary text: an example in JSON can end in it.
 */
export function findUnopenedPlaceholder(prompt: string): string | undefined {
  return UNOPENED_PLACEHOLDER.exec(withoutPlaceholders(prompt))?.[1];
}

/** With a dot for each, so that what is left on both sides is not read as one. */
function withoutPlaceholders(prompt: string): string {
  return prompt.replace(PLACEHOLDER, ".");
}

/** Takes a prompt that was checked. */
export function renderPrompt(prompt: string, values: Record<PromptPlaceholder, string>): string {
  return prompt.replace(PLACEHOLDER, (_, name: string) => values[name.trim() as PromptPlaceholder]);
}
