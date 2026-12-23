import type { BusinessInfo, KnowledgeContext, KnowledgeSource } from "../knowledge/knowledge-types.js";
import type { ConversationMessage } from "../conversation/conversation-types.js";
import type { Message } from "../clients/llm/llm-types.js";
import {
  DEFAULT_PROMPT_TEMPLATES,
  PROMPT_TEMPLATE_KEYS,
  type PromptTemplateKey,
  type PromptTemplates,
} from "../common/config/prompt-templates.js";

export interface BuildPromptMessagesInput {
  businessInfo: BusinessInfo;
  knowledge: KnowledgeContext;
  userMessage: string;
  history: ConversationMessage[];
  getSetting?: (key: string) => string | undefined;
}

export interface BuiltPromptMessages {
  messages: Message[];
  systemPrompt: string;
  knowledgePrompt: string;
  sources: KnowledgeSource[];
}

export function buildPromptMessages(input: BuildPromptMessagesInput): BuiltPromptMessages {
  const { knowledge } = input;
  const variables = {
    business_name: input.businessInfo.business_name || "this business",
    business_info_json: JSON.stringify(input.businessInfo, null, 2),
    knowledge_context: knowledge.promptPart || "No approved knowledge has been configured yet.",
    user_message: input.userMessage,
  };

  const rendered = PROMPT_TEMPLATE_KEYS.map((key) =>
    renderPromptTemplate(resolveTemplate(key, input.getSetting), variables),
  );
  const systemPrompt = rendered.filter(Boolean).join("\n\n");

  return {
    messages: [
      { role: "system", content: systemPrompt },
      ...input.history.map((message) => ({ role: message.role, content: message.content })),
    ],
    systemPrompt,
    knowledgePrompt: knowledge.promptPart,
    sources: knowledge.sources,
  };
}

export function getPromptTemplateSettings(getSetting: (key: string) => string | undefined): PromptTemplates {
  return Object.fromEntries(
    PROMPT_TEMPLATE_KEYS.map((key) => [key, getSetting(key) ?? DEFAULT_PROMPT_TEMPLATES[key]]),
  ) as PromptTemplates;
}

export function renderPromptTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => variables[key] ?? "");
}

function resolveTemplate(key: PromptTemplateKey, getSetting: BuildPromptMessagesInput["getSetting"]): string {
  const override = getSetting?.(key)?.trim();
  return override || DEFAULT_PROMPT_TEMPLATES[key];
}
