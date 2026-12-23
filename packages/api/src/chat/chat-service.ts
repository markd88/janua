import type { LlmClient } from "../clients/llm/llm-types.js";
import type { AppConfig } from "../common/config/config-types.js";
import { DEFAULT_PROMPT_TEMPLATES, PROMPT_TEMPLATE_KEYS } from "../common/config/prompt-templates.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import type { AgentTraceLogger, AgentTraceTurn } from "../common/trace/agent-trace.js";
import type { ConversationService } from "../conversation/conversation-service.js";
import type { ConversationMessage } from "../conversation/conversation-types.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import type { BusinessInfo, KnowledgeSource } from "../knowledge/knowledge-types.js";
import type { SiteService } from "../site/site-service.js";
import {
  assessAnswer,
  assessGrounding,
  detectQuestionSignals,
  type GroundingAssessment,
  type QuestionSignals,
} from "./answer-assessment-util.js";
import type { ChatEvent, ChatRequest } from "./chat-types.js";
import { classifyBusinessIntent, type BusinessIntentResult } from "./intent-service.js";
import { LeadCaptureFlow } from "./lead-intent-service.js";
import { buildPromptMessages, type BuiltPromptMessages } from "./prompt-config.js";

const DEDUPE_WINDOW_MS = 30_000;
const HISTORY_LIMIT = 20;

export interface ChatServiceDependencies {
  llm: LlmClient;
  siteService: SiteService;
  knowledgeService: KnowledgeService;
  conversationService: ConversationService;
  config: AppConfig;
  trace: AgentTraceLogger;
}

export type ChatService = ReturnType<typeof createChatService>;

interface Turn {
  input: ChatRequest;
  trace: AgentTraceTurn;
}

interface AnswerContext {
  history: ConversationMessage[];
  businessInfo: BusinessInfo;
  prompt: BuiltPromptMessages;
  questionSignals: QuestionSignals;
  grounding: GroundingAssessment;
}

export function createChatService({
  llm,
  siteService,
  knowledgeService,
  conversationService,
  config,
  trace: traceLogger,
}: ChatServiceDependencies) {
  const leadFlow = new LeadCaptureFlow({ triggerWords: config.leadCapture.triggerWords });

  function openConversation({ input, trace }: Turn): void {
    try {
      siteService.assertSiteToken(input.siteToken);
      conversationService.ensure({ conversationId: input.conversationId, visitorId: input.visitorId });
    } catch (error) {
      if (error instanceof UnauthorizedError) trace.error("chat.auth_failed", error);
      throw error;
    }
  }

  /** Saves the visitor's message, unless this is a retry, and returns the history including it. */
  function recordUserMessage(
    { input, trace }: Turn,
    recentMessages: ConversationMessage[],
    now: Date,
    isRetry: boolean,
  ): ConversationMessage[] {
    if (isRetry) {
      trace.event("message.deduplicated", {
        role: "user",
        contentChars: input.message.length,
        windowMs: DEDUPE_WINDOW_MS,
      });
      return recentMessages;
    }

    const message: ConversationMessage = { role: "user", content: input.message, createdAt: now.toISOString() };
    conversationService.appendMessage({
      conversationId: input.conversationId,
      visitorId: input.visitorId,
      message,
    });
    trace.event("message.appended", { role: "user", contentChars: input.message.length });
    return [...recentMessages, message].slice(-HISTORY_LIMIT);
  }

  function saveAnswer({ input }: Turn, content: string, sources: KnowledgeSource[]): void {
    conversationService.appendMessage({
      conversationId: input.conversationId,
      visitorId: input.visitorId,
      message: { role: "assistant", content, sources, createdAt: new Date().toISOString() },
    });
  }

  async function* replayAnswer({ input, trace }: Turn, answer: ConversationMessage): AsyncGenerator<ChatEvent> {
    const sources = answer.sources ?? [];
    yield { type: "token", content: answer.content };
    yield { type: "sources", sources };
    yield { type: "done", ok: true, deduplicated: true };
    trace.event("chat.done", {
      inputChars: input.message.length,
      outputChars: answer.content.length,
      chunkCount: 1,
      sourcesCount: sources.length,
      deduplicated: true,
    });
  }

  async function* redirectOffTopic(turn: Turn, content: string): AsyncGenerator<ChatEvent> {
    const { input, trace } = turn;
    yield { type: "token", content };
    saveAnswer(turn, content, []);
    trace.event("message.appended", {
      role: "assistant",
      contentChars: content.length,
      sourcesCount: 0,
      reason: "off_topic_redirect",
    });
    yield { type: "sources", sources: [] };
    yield { type: "done", ok: true };
    trace.event("chat.done", {
      inputChars: input.message.length,
      outputChars: content.length,
      chunkCount: 1,
      sourcesCount: 0,
      grounded: false,
      riskLevel: "not_assessed",
      leadTriggered: false,
      offTopicRejected: true,
    });
  }

  async function* streamAnswer(turn: Turn, context: AnswerContext): AsyncGenerator<ChatEvent> {
    const { input, trace } = turn;
    const { history, businessInfo, prompt, questionSignals, grounding } = context;
    let content = "";
    let chunkCount = 0;
    let totalTokens: number | undefined;
    let firstTokenMs: number | undefined;
    const startedAt = Date.now();
    trace.event("llm.stream.start", { messageCount: prompt.messages.length });

    try {
      for await (const chunk of llm.chat(prompt.messages)) {
        if (chunk.usage?.totalTokens !== undefined) totalTokens = chunk.usage.totalTokens;
        if (!chunk.content) continue;
        if (firstTokenMs === undefined) {
          firstTokenMs = Date.now() - startedAt;
          trace.event("llm.first_token", { firstTokenMs });
        }
        chunkCount += 1;
        content += chunk.content;
        yield { type: "token", content: chunk.content };
      }
      trace.event(
        "llm.output.final",
        { outputChars: content.length, chunkCount, totalTokens, firstTokenMs, durationMs: Date.now() - startedAt },
        { assistantMessage: content },
      );
      trace.event("answer.assessment", assessAnswer({ answer: content, grounding, questionSignals }));

      saveAnswer(turn, content, prompt.sources);
      trace.event("message.appended", {
        role: "assistant",
        contentChars: content.length,
        sourcesCount: prompt.sources.length,
      });
      yield { type: "sources", sources: prompt.sources };

      const decision = await leadFlow.decideCapture({ message: input.message, history, businessInfo, llm });
      trace.event("lead.decision", { shouldCapture: decision.shouldCapture, reason: decision.reason });
      if (decision.shouldCapture) yield { type: "lead", ...decision };

      yield { type: "done", ok: true };
      trace.event("chat.done", {
        inputChars: input.message.length,
        outputChars: content.length,
        chunkCount,
        sourcesCount: prompt.sources.length,
        grounded: grounding.grounded,
        riskLevel: grounding.riskLevel,
        leadTriggered: decision.shouldCapture,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      trace.error("chat.error", error, {
        outputChars: content.length,
        chunkCount,
        durationMs: Date.now() - startedAt,
      });
      yield { type: "error", message: error instanceof Error ? error.message : "Unexpected error" };
    }
  }

  return {
    /**
     * Runs one visitor turn. The promise rejects when the turn cannot start, for example on a bad site token.
     * Once it resolves, a failing model ends the events with an `error` event.
     */
    async runTurn(input: ChatRequest): Promise<AsyncIterable<ChatEvent>> {
      const { conversationId, visitorId, message } = input;
      const trace = traceLogger.startTurn({
        conversationId,
        visitorId,
        provider: config.llm.provider,
        model: selectedModelName(config),
      });
      const turn: Turn = { input, trace };
      const questionSignals = detectQuestionSignals(message);
      trace.event("chat.request", { inputChars: message.length, questionSignals }, { userMessage: message });

      openConversation(turn);
      const recentMessages = conversationService.loadRecent({ conversationId, visitorId, limit: HISTORY_LIMIT });
      const now = new Date();
      const previous = findRecentDuplicateUserTurn(recentMessages, message, now);
      if (previous?.assistantMessage) {
        trace.event("message.deduplicated", {
          role: "user",
          contentChars: message.length,
          windowMs: DEDUPE_WINDOW_MS,
          replayedAssistant: true,
        });
        return replayAnswer(turn, previous.assistantMessage);
      }

      const history = recordUserMessage(turn, recentMessages, now, previous !== undefined);
      trace.event(
        "conversation.context_loaded",
        {
          historyCount: history.length,
          historyChars: history.reduce((total, entry) => total + entry.content.length, 0),
          historyWindowLimit: HISTORY_LIMIT,
        },
        { history: history.map(({ role, content }) => ({ role, content })) },
      );

      // Read together, before the first model call, so the whole turn sees the same knowledge.
      const businessInfo = knowledgeService.getBusinessInfo();
      const qaPairs = knowledgeService.listQaPairs();
      const knowledge = knowledgeService.buildContext(message);

      const intent = await classifyBusinessIntent({ businessInfo, qaPairs, history, message, llm });
      const redirectMessage = offTopicRedirect(intent);
      traceIntent(trace, intent, redirectMessage);
      if (redirectMessage) return redirectOffTopic(turn, redirectMessage);

      const prompt = buildPromptMessages({
        businessInfo,
        knowledge,
        userMessage: message,
        history,
        getSetting: (key) => config.prompts[key as keyof typeof config.prompts],
      });
      const grounding = assessGrounding({
        questionSignals,
        sourcesCount: prompt.sources.length,
        knowledgeChars: prompt.knowledgePrompt.length,
      });
      tracePrompt(trace, { businessInfo, qaTotal: qaPairs.length, prompt, grounding, config });
      return streamAnswer(turn, { history, businessInfo, prompt, questionSignals, grounding });
    },
  };
}

function selectedModelName(config: AppConfig): string {
  if (config.llm.provider === "ollama") return config.llm.ollamaModel;
  if (config.llm.provider === "openai") return config.llm.openaiModel;
  return "fake";
}

/** The reply to an unrelated message, or undefined when the message should be answered. */
function offTopicRedirect(intent: BusinessIntentResult): string | undefined {
  if (intent.failed || intent.related) return undefined;
  return intent.redirectMessage || undefined;
}

function findRecentDuplicateUserTurn(
  messages: ConversationMessage[],
  content: string,
  now: Date,
): { assistantMessage?: ConversationMessage } | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user" || message.content !== content) continue;
    const createdAt = Date.parse(message.createdAt);
    if (Number.isNaN(createdAt) || now.getTime() - createdAt > DEDUPE_WINDOW_MS) continue;

    return { assistantMessage: messages.slice(index + 1).find((candidate) => candidate.role === "assistant") };
  }

  return undefined;
}

function traceIntent(trace: AgentTraceTurn, intent: BusinessIntentResult, redirectMessage: string | undefined): void {
  const { related, confidence, reason } = intent;
  const rejected = redirectMessage !== undefined;
  trace[rejected ? "warn" : "event"](
    "intent.assessment",
    { related, confidence, reason, failed: intent.failed === true, rejected },
    { redirectMessage: intent.redirectMessage },
  );
  if (rejected) {
    trace.warn("intent.off_topic_rejected", { confidence, reason, outputChars: redirectMessage.length });
  }
}

function tracePrompt(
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
    ["business_name", businessInfo.business_name],
    ["phone", businessInfo.phone],
    ["email", businessInfo.email],
    ["address", businessInfo.address],
    ["store_hours", businessInfo.store_hours],
    ["services", businessInfo.services],
    ...Object.entries(businessInfo.custom_fields),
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
