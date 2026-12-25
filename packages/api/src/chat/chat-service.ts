import type { LlmClient } from "../clients/llm/llm-types.js";
import type { AppConfig } from "../common/config/config-types.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import type { AgentTraceLogger, AgentTraceTurn } from "../common/trace/agent-trace.js";
import type { ConversationService } from "../conversation/conversation-service.js";
import type { ConversationMessage } from "../conversation/conversation-types.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { InsightService } from "../insight/insight-service.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import type { BusinessInfo, KnowledgeMatch, KnowledgeSource } from "../knowledge/knowledge-types.js";
import type { SiteService } from "../site/site-service.js";
import {
  assessAnswer,
  assessGrounding,
  detectQuestionSignals,
  type GroundingAssessment,
  type QuestionSignals,
} from "./answer-assessment-util.js";
import type { AssistantSettingsService } from "./assistant-settings-service.js";
import { traceIntent, tracePrompt } from "./chat-trace-util.js";
import type { ChatEvent, ChatRequest } from "./chat-types.js";
import { classifyBusinessIntent, type BusinessIntentResult } from "./intent-service.js";
import { decideLeadCapture } from "./lead-intent-service.js";
import { buildPromptMessages, type BuiltPromptMessages } from "./prompt-config.js";

const DEDUPE_WINDOW_MS = 30_000;
const HISTORY_LIMIT = 20;
const TURN_FAILED_MESSAGE = "The assistant is unavailable right now. Please try again.";
/** The widget shows the same text when it cannot reach the assistant. */
const ANSWER_LIMIT_MESSAGE =
  "I'm not able to answer that right now. Please leave your contact details and we'll follow up.";

export interface ChatServiceDependencies {
  llm: LlmClient;
  siteService: SiteService;
  knowledgeService: KnowledgeService;
  conversationService: ConversationService;
  dailyCountService: DailyCountService;
  insightService: InsightService;
  assistantSettingsService: AssistantSettingsService;
  config: AppConfig;
  trace: AgentTraceLogger;
  /** Milliseconds from any start. Not the system's clock, which can be set while an answer is written. */
  monotonicNow?: () => number;
}

export type ChatService = ReturnType<typeof createChatService>;

interface Turn {
  input: ChatRequest;
  trace: AgentTraceTurn;
  /** When the visitor's message arrived, by `monotonicNow`. */
  startedAt: number;
}

interface AnswerContext {
  history: ConversationMessage[];
  businessInfo: BusinessInfo;
  prompt: BuiltPromptMessages;
  bestMatch: KnowledgeMatch | null;
  isCoveredByBusinessInfo: boolean;
  questionSignals: QuestionSignals;
  grounding: GroundingAssessment;
  triggerWords: string[];
}

export function createChatService({
  llm,
  siteService,
  knowledgeService,
  conversationService,
  dailyCountService,
  insightService,
  assistantSettingsService,
  config,
  trace: traceLogger,
  monotonicNow = () => performance.now(),
}: ChatServiceDependencies) {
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
    dailyCountService.count("visitor_message");
    trace.event("message.appended", { role: "user", contentChars: input.message.length });
    return [...recentMessages, message].slice(-HISTORY_LIMIT);
  }

  function saveReply({ input }: Turn, content: string, sources: KnowledgeSource[]): void {
    conversationService.appendMessage({
      conversationId: input.conversationId,
      visitorId: input.visitorId,
      message: { role: "assistant", content, sources, createdAt: new Date().toISOString() },
    });
  }

  function saveAnswer(turn: Turn, content: string, sources: KnowledgeSource[]): void {
    saveReply(turn, content, sources);
    dailyCountService.count("answer");
  }

  /** Saves the reply before the stream starts, so that a repeated message always finds it and is not counted again. */
  function refuseAtLimit(turn: Turn): AsyncGenerator<ChatEvent> {
    const content = ANSWER_LIMIT_MESSAGE;
    saveReply(turn, content, []);
    dailyCountService.count("answer_limit_reached");
    dailyCountService.count("lead_form_shown");
    turn.trace.event("message.appended", {
      role: "assistant",
      contentChars: content.length,
      sourcesCount: 0,
      reason: "answer_limit",
    });
    return streamRefusal(turn, content);
  }

  /** A normal end of a turn and not an `error`, which the widget would meet with more attempts before its form. */
  async function* streamRefusal({ input, trace }: Turn, content: string): AsyncGenerator<ChatEvent> {
    yield { type: "token", content };
    yield { type: "sources", sources: [] };
    yield { type: "lead", shouldCapture: true, reason: "answer_limit" };
    yield { type: "done", ok: true };
    trace.event("chat.done", {
      inputChars: input.message.length,
      outputChars: content.length,
      chunkCount: 1,
      sourcesCount: 0,
      grounded: false,
      riskLevel: "not_assessed",
      leadTriggered: true,
      answerLimitReached: true,
    });
  }

  async function* replayAnswer({ input, trace }: Turn, answer: ConversationMessage): AsyncGenerator<ChatEvent> {
    const sources = answer.sources ?? [];
    // Known by its text, which is all that is stored of it. It asks for contact details, so the form belongs to it.
    const isRefusal = answer.content === ANSWER_LIMIT_MESSAGE;
    yield { type: "token", content: answer.content };
    yield { type: "sources", sources };
    // Not counted: the form was already counted with the refusal.
    if (isRefusal) yield { type: "lead", shouldCapture: true, reason: "answer_limit" };
    yield { type: "done", ok: true, deduplicated: true };
    trace.event("chat.done", {
      inputChars: input.message.length,
      outputChars: answer.content.length,
      chunkCount: 1,
      sourcesCount: sources.length,
      leadTriggered: isRefusal,
      deduplicated: true,
    });
  }

  async function* redirectOffTopic(
    turn: Turn,
    content: string,
    found: Pick<AnswerContext, "bestMatch" | "isCoveredByBusinessInfo">,
  ): AsyncGenerator<ChatEvent> {
    const { input, trace } = turn;
    // All of it is sent at once.
    const sentMs = Math.round(monotonicNow() - turn.startedAt);
    yield { type: "token", content };
    saveAnswer(turn, content, []);
    insightService.recordTurnedAway({ message: input.message, ...found });
    insightService.recordAnswerTimes({ firstTokenMs: sentMs, completeMs: sentMs });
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
    const { history, businessInfo, prompt, questionSignals, grounding, triggerWords } = context;
    const { bestMatch, isCoveredByBusinessInfo } = context;
    let content = "";
    let chunkCount = 0;
    let totalTokens: number | undefined;
    let firstTokenMs: number | undefined;
    /** By `monotonicNow`, as `turn.startedAt`. The other times here are only for the trace. */
    let firstTokenAt: number | undefined;
    const startedAt = Date.now();
    trace.event("llm.stream.start", { messageCount: prompt.messages.length });

    try {
      for await (const chunk of llm.chat(prompt.messages)) {
        if (chunk.usage?.totalTokens !== undefined) totalTokens = chunk.usage.totalTokens;
        if (!chunk.content) continue;
        if (firstTokenMs === undefined) {
          firstTokenAt = monotonicNow();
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
      if (content.trim()) insightService.recordAnswered({ message: input.message, bestMatch, isCoveredByBusinessInfo });
      trace.event("message.appended", {
        role: "assistant",
        contentChars: content.length,
        sourcesCount: prompt.sources.length,
      });
      yield { type: "sources", sources: prompt.sources };

      const decision = await decideLeadCapture({ message: input.message, history, businessInfo, llm, triggerWords });
      trace.event("lead.decision", { shouldCapture: decision.shouldCapture, reason: decision.reason });
      if (decision.shouldCapture) {
        dailyCountService.count("lead_form_shown");
        yield { type: "lead", ...decision };
      }

      if (firstTokenAt !== undefined) {
        // From the visitor's message, unlike the times in the trace.
        insightService.recordAnswerTimes({
          firstTokenMs: Math.round(firstTokenAt - turn.startedAt),
          completeMs: Math.round(monotonicNow() - turn.startedAt),
        });
      }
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
      logFailure("chat.error", error, { step: "answer" });
      trace.error("chat.error", error, {
        outputChars: content.length,
        chunkCount,
        durationMs: Date.now() - startedAt,
      });
      yield { type: "error", message: TURN_FAILED_MESSAGE };
    }
  }

  return {
    /**
     * Runs one visitor turn. The promise rejects when the turn cannot start, for example on a bad site token.
     * Once it resolves, a failing model ends the events with an `error` event.
     */
    async runTurn(input: ChatRequest): Promise<AsyncIterable<ChatEvent>> {
      const startedAt = monotonicNow();
      const { conversationId, visitorId, message } = input;
      const trace = traceLogger.startTurn({
        conversationId,
        visitorId,
        provider: config.llm.provider,
        model: selectedModelName(config),
      });
      const turn: Turn = { input, trace, startedAt };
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

      // Before the search, which can ask the model for a vector.
      if (assistantSettingsService.hasReachedAnswerLimit()) return refuseAtLimit(turn);

      // Read once, before the first model call, so the whole turn sees the same settings and knowledge.
      const { prompts, triggerWords } = assistantSettingsService.get();
      const built = await knowledgeService.buildContext(message);
      const { context: knowledge, matchedByWords, bestMatch, isCoveredByBusinessInfo, ...known } = built;
      const { businessInfo, qaPairs } = known;

      const intent = await classifyBusinessIntent({ ...known, history, message, llm });
      const redirectMessage = offTopicRedirect(intent, matchedByWords);
      traceIntent(trace, intent, redirectMessage);
      if (redirectMessage) {
        return redirectOffTopic(turn, redirectMessage, { bestMatch, isCoveredByBusinessInfo });
      }

      const prompt = buildPromptMessages({
        businessInfo,
        knowledge,
        userMessage: message,
        history,
        prompts,
      });
      const grounding = assessGrounding({
        questionSignals,
        sourcesCount: prompt.sources.length,
        knowledgeChars: prompt.knowledgePrompt.length,
      });
      tracePrompt(trace, { businessInfo, qaTotal: qaPairs.length, prompt, grounding, prompts });
      return streamAnswer(turn, {
        history,
        businessInfo,
        prompt,
        bestMatch,
        isCoveredByBusinessInfo,
        questionSignals,
        grounding,
        triggerWords,
      });
    },
  };
}

function selectedModelName(config: AppConfig): string {
  if (config.llm.provider === "ollama") return config.llm.ollamaModel;
  if (config.llm.provider === "openai") return config.llm.openaiModel;
  return "fake";
}

/**
 * The reply to an unrelated message, or undefined when the message should be answered. A message that an FAQ or a
 * passage matches by its words is always answered: that is better evidence than the model's guess. A match by meaning
 * alone is not, because what counts as similar is itself a guess.
 */
function offTopicRedirect(intent: BusinessIntentResult, matchedByWords: boolean): string | undefined {
  if (matchedByWords || intent.failed || intent.related) return undefined;
  return intent.redirectMessage || undefined;
}

/**
 * The same message from a moment ago, with its answer if one is saved. The window begins when the answer was saved, and
 * not when the visitor asked, because a slow model can need most of it. Without an answer, it begins with the message.
 */
function findRecentDuplicateUserTurn(
  messages: ConversationMessage[],
  content: string,
  now: Date,
): { assistantMessage?: ConversationMessage } | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user" || message.content !== content) continue;
    // Right after it: what comes after another message of the visitor answers that one.
    const next = messages[index + 1];
    const assistantMessage = next?.role === "assistant" ? next : undefined;
    const since = Date.parse((assistantMessage ?? message).createdAt);
    if (Number.isNaN(since) || now.getTime() - since > DEDUPE_WINDOW_MS) continue;

    return { assistantMessage };
  }

  return undefined;
}
