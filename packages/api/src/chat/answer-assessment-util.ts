export type QuestionSignals = ReturnType<typeof detectQuestionSignals>;
export type GroundingAssessment = ReturnType<typeof assessGrounding>;

/** Spots questions whose answer has to come from the business's own facts. */
export function detectQuestionSignals(message: string) {
  const normalized = message.toLowerCase();
  const pricing = includesAny(normalized, [
    "price",
    "pricing",
    "quote",
    "cost",
    "fee",
    "多少钱",
    "价格",
    "报价",
    "费用",
  ]);
  const deployment = includesAny(normalized, [
    "deploy",
    "deployment",
    "self-host",
    "private",
    "私有化",
    "部署",
    "本地",
  ]);
  const contact = includesAny(normalized, ["phone", "email", "contact", "address", "电话", "邮箱", "联系", "地址"]);
  const booking = includesAny(normalized, ["book", "appointment", "schedule", "预约", "预订"]);
  return {
    pricing,
    deployment,
    contact,
    booking,
    requiresBusinessFact: pricing || deployment || contact || booking,
  };
}

/** Rates how likely an answer is to be made up, given what knowledge was found. */
export function assessGrounding(input: {
  questionSignals: QuestionSignals;
  sourcesCount: number;
  knowledgeChars: number;
}) {
  const riskReasons: string[] = [];
  if (input.sourcesCount === 0) riskReasons.push("no_relevant_source");
  if (input.knowledgeChars === 0) riskReasons.push("empty_knowledge_context");
  if (input.questionSignals.requiresBusinessFact && input.sourcesCount === 0) {
    riskReasons.push("business_fact_question_without_source");
  }
  if (input.questionSignals.pricing && input.sourcesCount === 0) {
    riskReasons.push("pricing_question_without_source");
  }

  const riskLevel = riskReasons.length === 0 ? "low" : input.questionSignals.requiresBusinessFact ? "high" : "medium";
  return {
    grounded: input.sourcesCount > 0 && input.knowledgeChars > 0,
    riskLevel,
    riskReasons,
    recommendedBehavior: riskLevel === "high" ? "answer_with_uncertainty_or_handoff" : "answer_normally",
  };
}

/** Checks whether an answer hedged when it should have. */
export function assessAnswer(input: {
  answer: string;
  grounding: GroundingAssessment;
  questionSignals: QuestionSignals;
}) {
  const normalizedAnswer = input.answer.toLowerCase();
  const uncertaintySignals = includesAny(normalizedAnswer, [
    "do not have",
    "don't have",
    "not available",
    "没有",
    "不清楚",
    "无法确认",
    "需要进一步确认",
  ]);
  const containsPricingClaim = input.questionSignals.pricing && /\d|[$¥€£]/.test(input.answer);
  const shouldHaveQualified = input.grounding.riskLevel === "high";

  return {
    grounded: input.grounding.grounded,
    riskLevel: input.grounding.riskLevel,
    containsPricingClaim,
    containsUncertaintyQualifier: uncertaintySignals,
    shouldHaveQualified,
    answeredWithoutQualifier: shouldHaveQualified && !uncertaintySignals,
  };
}

function includesAny(value: string, candidates: string[]): boolean {
  return candidates.some((candidate) => value.includes(candidate));
}
