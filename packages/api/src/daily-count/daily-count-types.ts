/** What is counted per day. docs/architecture.md says when each one is. */
export const DAILY_METRICS = [
  "conversation_started",
  "visitor_message",
  "answer",
  "lead_captured",
  "lead_form_shown",
  "model_failure",
] as const;
export type DailyMetric = (typeof DAILY_METRICS)[number];
