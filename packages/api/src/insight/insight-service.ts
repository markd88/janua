import { logFailure } from "../common/error/log-failure.js";
import type { KnowledgeMatch } from "../knowledge/knowledge-types.js";
import type { AnswerTimeDao } from "./answer-time-dao.js";
import {
  ANSWER_TIME_EDGES,
  MATCH_DAYS,
  MAX_QUESTIONS_PER_DAY,
  OVER_LAST_EDGE,
  QUESTION_DAYS,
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
  now = () => new Date(),
}: {
  answerTimeDao: AnswerTimeDao;
  knowledgeMatchDao: KnowledgeMatchDao;
  unansweredQuestionDao: UnansweredQuestionDao;
  now?: () => Date;
}) {
  const today = () => dayOf(now());
  /** The first day of a period that ends today. */
  const firstDayOf = (days: number) => dayOf(new Date(now().getTime() - (days - 1) * DAY_MS));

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

    /** Deletes what is older than its limit. */
    cleanupExpired(): { questionsDeleted: number; matchesDeleted: number } {
      return {
        questionsDeleted: unansweredQuestionDao.deleteBefore(firstDayOf(QUESTION_DAYS)),
        matchesDeleted: knowledgeMatchDao.deleteBefore(firstDayOf(MATCH_DAYS)),
      };
    },
  };
}

function dayOf(date: Date): string {
  return date.toISOString().slice(0, "YYYY-MM-DD".length);
}

function bucketOf(ms: number): number {
  return ANSWER_TIME_EDGES.find((edge) => ms <= edge) ?? OVER_LAST_EDGE;
}
