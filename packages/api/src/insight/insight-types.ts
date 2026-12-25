/** Upper edges in milliseconds. An edge belongs to its own bucket. */
export const ANSWER_TIME_EDGES = [1_000, 2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000, 60_000] as const;
/** The bucket of everything above the last edge. */
export const OVER_LAST_EDGE = 0;

/** Both begin with the visitor's message. docs/architecture.md says when each one ends. */
export const ANSWER_MEASURES = ["first_token", "complete"] as const;
export type AnswerMeasure = (typeof ANSWER_MEASURES)[number];

/** How long each is kept, in days, today included. */
export const QUESTION_DAYS = 30;
export const MATCH_DAYS = 90;
/** Different ones. A script could otherwise fill the table. */
export const MAX_QUESTIONS_PER_DAY = 200;
