import { logFailure } from "../common/error/log-failure.js";
import type { AnswerTimeDao } from "./answer-time-dao.js";
import { ANSWER_TIME_EDGES, OVER_LAST_EDGE } from "./insight-types.js";

export type InsightService = ReturnType<typeof createInsightService>;

/** `now` is the system's time unless a test sets it. */
export function createInsightService({
  answerTimeDao,
  now = () => new Date(),
}: {
  answerTimeDao: AnswerTimeDao;
  now?: () => Date;
}) {
  const today = () => now().toISOString().slice(0, "YYYY-MM-DD".length);

  return {
    /** Adds one completed answer to today's sums, in UTC. Never throws. */
    recordAnswerTimes({ firstTokenMs, completeMs }: { firstTokenMs: number; completeMs: number }): void {
      try {
        const day = today();
        answerTimeDao.add({ day, measure: "first_token", upToMs: bucketOf(firstTokenMs), ms: firstTokenMs });
        answerTimeDao.add({ day, measure: "complete", upToMs: bucketOf(completeMs), ms: completeMs });
      } catch (error) {
        logFailure("insight.failed", error);
      }
    },
  };
}

function bucketOf(ms: number): number {
  return ANSWER_TIME_EDGES.find((edge) => ms <= edge) ?? OVER_LAST_EDGE;
}
