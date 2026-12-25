import { NotFoundError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import { paginate, type Page, type PaginationInput } from "../common/http/pagination.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { DailyMetric } from "../daily-count/daily-count-types.js";
import type { KnowledgeMatch } from "../knowledge/knowledge-types.js";
import type { AnswerTimeDao, AnswerTimeSum } from "./answer-time-dao.js";
import {
  ANSWER_TIME_EDGES,
  MATCH_DAYS,
  MAX_QUESTIONS_PER_DAY,
  MAX_TURNED_AWAY_PER_DAY,
  OVER_LAST_EDGE,
  QUESTION_DAYS,
  TOP_MATCHES,
  type AnswerMeasure,
  type AnswerTime,
  type Insights,
  type ModelStatus,
  type UnansweredQuestion,
} from "./insight-types.js";
import type { KnowledgeMatchDao } from "./knowledge-match-dao.js";
import type { UnansweredQuestionDao } from "./unanswered-question-dao.js";
import { toUnansweredQuestion } from "./unanswered-question-util.js";

/** A visitor's message that got a reply, and what the search found for it. */
export interface AskedMessage {
  message: string;
  bestMatch: KnowledgeMatch | null;
  isCoveredByBusinessInfo: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type InsightService = ReturnType<typeof createInsightService>;

/** `now` is the system's time unless a test sets it. */
export function createInsightService({
  answerTimeDao,
  knowledgeMatchDao,
  unansweredQuestionDao,
  dailyCountService,
  now = () => new Date(),
}: {
  answerTimeDao: AnswerTimeDao;
  knowledgeMatchDao: KnowledgeMatchDao;
  unansweredQuestionDao: UnansweredQuestionDao;
  dailyCountService: DailyCountService;
  now?: () => Date;
}) {
  const today = () => dayOf(now());
  /** The days of a period that ends today, oldest first. */
  function daysOf(length: number): string[] {
    const end = now().getTime();
    return Array.from({ length }, (_, index) => dayOf(new Date(end - (length - 1 - index) * DAY_MS)));
  }
  const firstDayOf = (days: number) => daysOf(days)[0];

  /** Keeps the message if it is a question that nothing covers, and nothing about who asked. */
  function keepQuestion({ message, isCoveredByBusinessInfo }: AskedMessage, isTurnedAway: boolean): void {
    const question = isCoveredByBusinessInfo ? undefined : toUnansweredQuestion(message);
    if (!question) return;
    unansweredQuestionDao.add(
      today(),
      { ...question, isTurnedAway },
      { maxPerDay: MAX_QUESTIONS_PER_DAY, maxTurnedAwayPerDay: MAX_TURNED_AWAY_PER_DAY },
    );
  }

  /** The days of a period with their counts. Throws when they cannot be read. */
  function readCounts(length: number) {
    const period = daysOf(length);
    const [from, to] = [period[0], period[period.length - 1]];
    const counts = dailyCountService.list(from, to);
    const countedSince = dailyCountService.firstDay();
    const totalOf = (metric: DailyMetric, day?: string) =>
      sum(
        counts.filter((entry) => entry.metric === metric && (day === undefined || entry.day === day)),
        ({ count }) => count,
      );
    return {
      ...{ period, from, to, countedSince, totalOf },
      /** Null before the first day with any count: nothing is known about it. */
      onDay: (metric: DailyMetric, day: string) =>
        countedSince !== null && day >= countedSince ? totalOf(metric, day) : null,
    };
  }

  return {
    /** Adds one completed answer to today's sums, in UTC. The times are whole milliseconds. Never throws. */
    recordAnswerTimes({ firstTokenMs, completeMs }: { firstTokenMs: number; completeMs: number }): void {
      try {
        const day = today();
        // Together, so that both measures always have the same number of answers.
        answerTimeDao.transaction(() => {
          answerTimeDao.add({ day, measure: "first_token", upToMs: bucketOf(firstTokenMs), ms: firstTokenMs });
          answerTimeDao.add({ day, measure: "complete", upToMs: bucketOf(completeMs), ms: completeMs });
        });
      } catch (error) {
        logFailure("insight.failed", error, { step: "times" });
      }
    },

    /**
     * Counts what an answered message matched best, or keeps the message if it is a question that nothing covers. Keeps
     * nothing about who asked. Never throws, and logs no part of the message.
     */
    recordAnswered(asked: AskedMessage): void {
      const { bestMatch } = asked;
      try {
        if (bestMatch) knowledgeMatchDao.add(today(), bestMatch);
        else keepQuestion(asked, false);
      } catch (error) {
        logFailure("insight.failed", error, { step: bestMatch ? "match" : "question" });
      }
    },

    /**
     * The same for a message that the assistant turned away as unrelated to the business, but without counting a match,
     * because the visitor got nothing of it. Never throws, and logs no part of the message.
     */
    recordTurnedAway(asked: AskedMessage): void {
      try {
        if (!asked.bestMatch) keepQuestion(asked, true);
      } catch (error) {
        logFailure("insight.failed", error, { step: "question" });
      }
    },

    /** What the page Activity shows of the last `days` days. Throws when it cannot be read. */
    getInsights(days: number): Insights {
      const { period, from, to, countedSince, totalOf, onDay } = readCounts(days);
      return {
        from,
        to,
        countedSince,
        totals: {
          conversations: totalOf("conversation_started"),
          newLeads: totalOf("lead_captured"),
          leadFormsShown: totalOf("lead_form_shown"),
        },
        days: period.map((day) => ({
          day,
          conversations: onDay("conversation_started", day),
          newLeads: onDay("lead_captured", day),
        })),
        matchedSince: knowledgeMatchDao.firstDay(),
        topMatches: knowledgeMatchDao.top(from, to, TOP_MATCHES).map(({ kind, key, label, count }) => ({
          kind,
          label,
          url: kind === "page" ? key : null,
          count,
        })),
      };
    },

    /** What the page System shows of the model in the last `days` days. Throws when it cannot be read. */
    getModelStatus(days: number): ModelStatus {
      const { period, from, to, countedSince, totalOf, onDay } = readCounts(days);
      const times = answerTimeDao.list(from, to);
      const timeOf = (measure: AnswerMeasure, day?: string) =>
        toAnswerTime(times.filter((time) => time.measure === measure && (day === undefined || time.day === day)));
      const total = totalOf("model_failure");
      const reasons = {
        timeout: totalOf("model_failure_timeout"),
        refused: totalOf("model_failure_refused"),
        unreachable: totalOf("model_failure_unreachable"),
        other: totalOf("model_failure_other"),
      };
      const known = sum(Object.values(reasons), (count) => count);
      return {
        from,
        to,
        countedSince,
        timedSince: answerTimeDao.firstDay(),
        failures: { total, ...reasons, unknown: Math.max(0, total - known) },
        firstToken: timeOf("first_token"),
        complete: timeOf("complete"),
        days: period.map((day) => ({
          day,
          failures: onDay("model_failure", day),
          averageCompleteMs: timeOf("complete", day)?.averageMs ?? null,
        })),
      };
    },

    /** The questions of the last 30 days that nothing covered, those asked most first. */
    listUnanswered(input: PaginationInput): Page<UnansweredQuestion> {
      const period = daysOf(QUESTION_DAYS);
      return paginate(unansweredQuestionDao.list(period[0], period[period.length - 1]), input);
    },

    /** Deletes a question from every day. Throws NotFoundError if there is none. */
    deleteUnanswered(id: string): void {
      if (!unansweredQuestionDao.delete(id)) throw new NotFoundError("Question not found");
    },

    /**
     * Deletes what is older than its limit, and says how many rows that were. A step that fails is logged, has no
     * number, and does not keep the other from running. Never throws.
     */
    cleanupExpired(): { questionsDeleted?: number; matchesDeleted?: number } {
      return {
        questionsDeleted: cleanUp("cleanup_questions", () =>
          unansweredQuestionDao.deleteBefore(firstDayOf(QUESTION_DAYS)),
        ),
        matchesDeleted: cleanUp("cleanup_matches", () => knowledgeMatchDao.deleteBefore(firstDayOf(MATCH_DAYS))),
      };
    },
  };
}

function dayOf(date: Date): string {
  return date.toISOString().slice(0, "YYYY-MM-DD".length);
}

function cleanUp(step: string, work: () => number): number | undefined {
  try {
    return work();
  } catch (error) {
    logFailure("insight.failed", error, { step });
    return undefined;
  }
}

function toAnswerTime(times: AnswerTimeSum[]): AnswerTime | null {
  const count = sum(times, (time) => time.count);
  if (count === 0) return null;
  return {
    count,
    averageMs: Math.round(sum(times, (time) => time.totalMs) / count),
    halfWithinMs: edgeWithin(times, count, 50),
    mostWithinMs: edgeWithin(times, count, 95),
  };
}

/** The edge that this share of the `total` answers stayed within, or null if that is above the last edge. */
function edgeWithin(times: AnswerTimeSum[], total: number, percent: number): number | null {
  const rank = Math.ceil((total * percent) / 100);
  const countUpTo = (edge: number) =>
    sum(
      times.filter(({ upToMs }) => upToMs !== OVER_LAST_EDGE && upToMs <= edge),
      ({ count }) => count,
    );
  return ANSWER_TIME_EDGES.find((edge) => countUpTo(edge) >= rank) ?? null;
}

function sum<T>(items: T[], valueOf: (item: T) => number): number {
  return items.reduce((total, item) => total + valueOf(item), 0);
}

function bucketOf(ms: number): number {
  return ANSWER_TIME_EDGES.find((edge) => ms <= edge) ?? OVER_LAST_EDGE;
}
