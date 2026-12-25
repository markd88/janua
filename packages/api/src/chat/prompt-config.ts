import type { BusinessInfo, KnowledgeContext, KnowledgeSource } from "../knowledge/knowledge-types.js";
import type { ConversationMessage } from "../conversation/conversation-types.js";
import type { Message } from "../clients/llm/llm-types.js";
import { PROMPT_NAMES, renderPrompt, type Prompts } from "./prompt-templates.js";

export interface BuildPromptMessagesInput {
  businessInfo: BusinessInfo;
  knowledge: KnowledgeContext;
  userMessage: string;
  history: ConversationMessage[];
  prompts: Prompts;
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
    business_name: input.businessInfo.businessName || "this business",
    business_info_json: JSON.stringify(input.businessInfo, null, 2),
    knowledge_context: knowledge.promptPart || "No approved knowledge has been configured yet.",
    user_message: input.userMessage,
  };

  const rendered = PROMPT_NAMES.map((name) => renderPrompt(input.prompts[name], variables));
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
