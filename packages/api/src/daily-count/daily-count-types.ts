/** What is counted per day. docs/architecture.md says when each one is. */
export const DAILY_METRICS = [
  "conversation_started",
  "visitor_message",
  "answer",
  "lead_captured",
  "lead_form_shown",
  "model_failure",
  "model_failure_timeout",
  "model_failure_refused",
  "model_failure_unreachable",
  "model_failure_other",
  "answer_limit_reached",
] as const;
export type DailyMetric = (typeof DAILY_METRICS)[number];
