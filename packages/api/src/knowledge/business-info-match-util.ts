import type { BusinessInfo } from "./knowledge-types.js";
import { isSameWord, questionWords, wordsOf } from "./question-words-util.js";

/** Words that ask for a field, whatever its text says. They count only while the field is filled. */
const ASKING_WORDS: Record<Exclude<keyof BusinessInfo, "customFields">, string> = {
  businessName: "business company name called",
  phone: "phone telephone mobile number call reach contact",
  email: "email mail address reach contact",
  address: "address located location place street city directions find",
  storeHours:
    "open opening close closed closing hours today tomorrow tonight weekend weekday weekdays " +
    "monday tuesday wednesday thursday friday saturday sunday morning afternoon evening " +
    "days late work available",
  services: "service services offer offers sell provide products",
};

/** `questionWords` drops these, and what is left would look covered: a service does not say what it costs. */
const ASKS_FOR_AN_AMOUNT = /\bhow\s+(much|many|long|often|far)\b/i;

/**
 * Whether the business info, which the model always has, says something about every word of the question. By words
 * only, and in doubt it does not.
 */
export function isCoveredByBusinessInfo(question: string, businessInfo: BusinessInfo): boolean {
  if (ASKS_FOR_AN_AMOUNT.test(question)) return false;
  const { customFields, ...fields } = businessInfo;
  const covered = [
    ...Object.entries(fields).map(([field, value]) => [ASKING_WORDS[field as keyof typeof fields], value]),
    ...Object.entries(customFields),
  ]
    .filter(([, value]) => value.trim() !== "")
    .flatMap(([asking, value]) => wordsOf(`${asking} ${value}`));
  return questionWords(question).every((word) => covered.some((coveredWord) => isSameWord(word, coveredWord)));
}
