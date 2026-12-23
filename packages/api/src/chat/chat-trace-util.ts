import type { AppConfig } from "../common/config/config-types.js";
import { DEFAULT_PROMPT_TEMPLATES, PROMPT_TEMPLATE_KEYS } from "../common/config/prompt-templates.js";
import type { AgentTraceTurn } from "../common/trace/agent-trace.js";
import type { BusinessInfo, KnowledgeSource } from "../knowledge/knowledge-types.js";
import type { GroundingAssessment } from "./answer-assessment-util.js";
import type { BusinessIntentResult } from "./intent-service.js";
import type { BuiltPromptMessages } from "./prompt-config.js";

export function traceIntent(
  trace: AgentTraceTurn,
  intent: BusinessIntentResult,
  redirectMessage: string | undefined,
): void {
  const { related, confidence, reason } = intent;
  const rejected = redirectMessage !== undefined;
  trace[rejected ? "warn" : "event"](
    "intent.assessment",
    { related, confidence, failed: intent.failed === true, rejected },
    // The model words the reason itself and may repeat the visitor's message in it.
    { reason, redirectMessage: intent.redirectMessage },
  );
  if (rejected) {
    trace.warn("intent.off_topic_rejected", { confidence, outputChars: redirectMessage.length });
  }
}

export function tracePrompt(
  trace: AgentTraceTurn,
  input: {
    businessInfo: BusinessInfo;
    qaTotal: number;
    prompt: BuiltPromptMessages;
    grounding: GroundingAssessment;
    config: AppConfig;
  },
): void {
  const { prompt, grounding, config } = input;
  const sourceSummary = summarizeSources(prompt.sources);
  trace.event(
    "knowledge.selected",
    {
      businessInfoFields: businessInfoFields(input.businessInfo),
      qaTotal: input.qaTotal,
      qaMatched: sourceSummary.qaCount,
      sourcesCount: prompt.sources.length,
      sourceSummary,
      knowledgeChars: prompt.knowledgePrompt.length,
    },
    { sources: prompt.sources, knowledgeContext: prompt.knowledgePrompt },
  );
  trace[grounding.riskLevel === "high" ? "warn" : "event"]("grounding.assessment", { ...grounding, sourceSummary });
  trace.event(
    "prompt.built",
    {
      messageCount: prompt.messages.length,
      systemPromptChars: prompt.systemPrompt.length,
      knowledgeChars: prompt.knowledgePrompt.length,
      antiHallucinationEnabled: Boolean(config.prompts["prompt.anti_hallucination"].trim()),
      promptTemplateModes: promptTemplateModes(config),
    },
    { messages: prompt.messages },
  );
}

function businessInfoFields(businessInfo: BusinessInfo): string[] {
  return [
    ["business_name", businessInfo.businessName],
    ["phone", businessInfo.phone],
    ["email", businessInfo.email],
    ["address", businessInfo.address],
    ["store_hours", businessInfo.storeHours],
    ["services", businessInfo.services],
    ...Object.entries(businessInfo.customFields),
  ].flatMap(([field, value]) => (value.trim().length > 0 ? [field] : []));
}

function summarizeSources(sources: KnowledgeSource[]) {
  return {
    businessInfoCount: sources.filter((source) => source.type === "business_info").length,
    qaCount: sources.filter((source) => source.type === "qa").length,
    fields: sources.flatMap((source) => (source.type === "business_info" && source.field ? [source.field] : [])),
    qaIds: sources.flatMap((source) => (source.type === "qa" && source.id ? [source.id] : [])),
  };
}

function promptTemplateModes(config: AppConfig): Record<string, "default" | "custom"> {
  return Object.fromEntries(
    PROMPT_TEMPLATE_KEYS.map((key) => [
      key,
      config.prompts[key] === DEFAULT_PROMPT_TEMPLATES[key] ? "default" : "custom",
    ]),
  );
}
