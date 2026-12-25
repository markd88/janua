import { createHash } from "node:crypto";
import { questionWords, wordsOf } from "../knowledge/question-words-util.js";

const MAX_QUESTION_CHARACTERS = 300;
const ID_CHARACTERS = 32;
const EMAIL_PLACEHOLDER = "[email]";
const NUMBER_PLACEHOLDER = "[number]";

/** Characters that do not show, which a copied phone number often has around it or inside. */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const SPACES = /[\s\p{Cc}]+/gu;

// Visitors choose the text, up to 4,000 characters, so each part of these has a limit and none can match in many ways.
/** Leaves the punctuation after the address, so that a question mark survives. */
const EMAIL = /[^\s@]{1,64}@{1,3}[^\s@]{0,252}[^\s@.,;:!?)]/gu;
/** Such as "ada @ example.com". The dot tells it from "open @ noon". */
const SPACED_EMAIL = /[^\s@]{1,64} ?@ ?[^\s@.]{1,63}\.[^\s@]{0,252}[^\s@.,;:!?)]/gu;
/** Seven digits or more, of any script, with what people write between the digits of a phone number. */
const LONG_NUMBER = /\+?\(?\p{Nd}(?:[\s()./\p{Pd}\u2212\u00B7\u2022]{0,5}\p{Nd}){6,}/gu;

const QUESTION_MARK = /[?\u061F]/;
const BEGINS_AS_QUESTION =
  /^(?:(?:hi|hello|hey)\b[^\p{L}\p{N}]*)?(?:what|when|where|which|who|whom|whose|why|how|can|could|do|does|did|is|are|was|were|will|would|should|may|has|have|any)\b/iu;

/**
 * What may be stored of a message that nothing covered, or undefined if it does not read as a question or says nothing
 * by itself. Email addresses and long numbers are masked first, before anything is cut. The ID is the same for the same
 * words.
 */
export function toUnansweredQuestion(message: string): { id: string; question: string } | undefined {
  const text = message.normalize("NFKC").replace(INVISIBLE, "").replace(SPACES, " ").trim();
  const masked = text
    .replace(EMAIL, EMAIL_PLACEHOLDER)
    .replace(SPACED_EMAIL, EMAIL_PLACEHOLDER)
    .replace(LONG_NUMBER, NUMBER_PLACEHOLDER);
  // With something masked, "Can you call Ada at [number]" is a wish for contact and holds a name.
  const isQuestion = QUESTION_MARK.test(masked) || (masked === text && BEGINS_AS_QUESTION.test(masked));
  if (!isQuestion) return undefined;
  const ownWords = masked.replaceAll(EMAIL_PLACEHOLDER, " ").replaceAll(NUMBER_PLACEHOLDER, " ");
  if (questionWords(ownWords).length === 0) return undefined;

  // Not half of a character that takes two, such as an emoji.
  const question = masked
    .slice(0, MAX_QUESTION_CHARACTERS)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  const id = createHash("sha256").update(wordsOf(question).join(" ")).digest("hex").slice(0, ID_CHARACTERS);
  return { id, question };
}
