import { NotFoundError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import { paginate, type Page, type PaginationInput } from "../common/http/pagination.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { DailyMetric } from "../daily-count/daily-count-types.js";
import type { KnowledgeMatch } from "../knowledge/knowledge-types.js";
import type { AnswerTimeDao } from "./answer-time-dao.js";
import {
  ANSWER_TIME_EDGES,
  MATCH_DAYS,
  MAX_QUESTIONS_PER_DAY,
  OVER_LAST_EDGE,
  QUESTION_DAYS,
  TOP_MATCHES,
  type Insights,
  type UnansweredQuestion,
} from "./insight-types.js";
import type { KnowledgeMatchDao } from "./knowledge-match-dao.js";
import type { UnansweredQuestionDao } from "./unanswered-question-dao.js";
import { toUnansweredQuestion } from "./unanswered-question-util.js";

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
    recordAnswered({
      message,
      bestMatch,
      isCoveredByBusinessInfo,
    }: {
      message: string;
      bestMatch: KnowledgeMatch | null;
      isCoveredByBusinessInfo: boolean;
    }): void {
      try {
        if (bestMatch) {
          knowledgeMatchDao.add(today(), bestMatch);
          return;
        }
        const question = isCoveredByBusinessInfo ? undefined : toUnansweredQuestion(message);
        if (question) unansweredQuestionDao.add(today(), question, MAX_QUESTIONS_PER_DAY);
      } catch (error) {
        logFailure("insight.failed", error, { step: bestMatch ? "match" : "question" });
      }
    },

    /** What the page Activity shows of the last `days` days. Throws when it cannot be read. */
    getInsights(days: number): Insights {
      const period = daysOf(days);
      const [from, to] = [period[0], period[period.length - 1]];
      const counts = dailyCountService.list(from, to);
      const countedSince = dailyCountService.firstDay();
      const countOf = (metric: DailyMetric, day?: string) =>
        counts
          .filter((entry) => entry.metric === metric && (day === undefined || entry.day === day))
          .reduce((total, entry) => total + entry.count, 0);
      return {
        from,
        to,
        countedSince,
        totals: {
          conversations: countOf("conversation_started"),
          newLeads: countOf("lead_captured"),
          leadFormsShown: countOf("lead_form_shown"),
        },
        days: period.map((day) => {
          const isKnown = countedSince !== null && day >= countedSince;
          return {
            day,
            conversations: isKnown ? countOf("conversation_started", day) : null,
            newLeads: isKnown ? countOf("lead_captured", day) : null,
          };
        }),
        matchedSince: knowledgeMatchDao.firstDay(),
        topMatches: knowledgeMatchDao.top(from, to, TOP_MATCHES).map(({ kind, key, label, count }) => ({
          kind,
          label,
          url: kind === "page" ? key : null,
          count,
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

function bucketOf(ms: number): number {
  return ANSWER_TIME_EDGES.find((edge) => ms <= edge) ?? OVER_LAST_EDGE;
}
