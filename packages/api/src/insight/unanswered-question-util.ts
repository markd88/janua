import { createHash } from "node:crypto";
import { questionWords, wordsOf } from "../knowledge/question-words-util.js";

const MAX_QUESTION_CHARACTERS = 300;
const ID_CHARACTERS = 32;
const EMAIL_PLACEHOLDER = "[email]";
const NUMBER_PLACEHOLDER = "[number]";
const LINK_PLACEHOLDER = "[link]";
const PLACEHOLDERS = /\[(?:email|number|link)\]/g;
/** What a cut can leave of a placeholder at the end. */
const PART_OF_PLACEHOLDER = /\[[a-z]{0,6}$/;

/** Characters that do not show, which a copied phone number often has around it or inside, and the frame of a keycap. */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u20E3]/gu;
const SPACES = /[\s\p{Cc}]+/gu;

/**
 * What a web address or a written-out email address usually ends with. Without it, "node.js/react", "Dr.Smith/Jones" and
 * "at polka dot cafe" look the same as an address.
 */
const KNOWN_ENDINGS =
  "ae|ai|app|at|au|be|biz|br|ca|ch|cn|co|com|cz|de|dev|dk|edu|ee|es|eu|fi|fr|gg|gov|gr|hk|ie|il|in|info|io|it|jp|kr|link|lu|ly|me|mx|net|nl|no|nz|online|org|page|pl|pt|ru|se|sg|shop|site|store|to|tr|tv|tw|ua|uk|us|xyz|za";
/** Those that are also common words: "look at the dot to see" and "meet at polka dot page" are no addresses. */
const ENDINGS_LIKE_WORDS = ["link", "me", "page", "to"];
const WRITTEN_ENDINGS = KNOWN_ENDINGS.split("|")
  .filter((ending) => !ENDINGS_LIKE_WORDS.includes(ending))
  .join("|");

// Visitors choose the text, up to 4,000 characters, and NFKC can make it 18 times as long. So each part of these has a
// limit, or can begin only after a fixed text, and none can match in many ways.
/**
 * With its scheme or "www.", or a host with a known ending and a path. Leaves the punctuation after it, so that a
 * question mark survives.
 */
const LINK = new RegExp(
  String.raw`(?:\bhttps?:\/\/|\bwww\.)\S*[^\s.,;:!?)]|(?<![\w.@-])(?:[\w-]{1,63}\.){1,4}(?:${KNOWN_ENDINGS})\/(?:\S*[^\s.,;:!?)])?`,
  "giu",
);
/** Leaves the punctuation after the address too. */
const EMAIL = /[^\s@]{1,64}@{1,3}[^\s@]{0,252}[^\s@.,;:!?)]/gu;
/** Such as "ada @ example.com". The dot tells it from "open @ noon". */
const SPACED_EMAIL = /[^\s@]{1,64} ?@ ?[^\s@.]{1,63}\.[^\s@]{0,252}[^\s@.,;:!?)]/gu;
/**
 * Such as "ada(at)example.com", "ada [at] example [dot] com" and "ada at example dot com". Without brackets around "at"
 * it needs a written "dot", because "Can I pay at shop.example" is no address, and then a known ending that is no
 * common word, or a name before "at" that no word looks like, because "Can we meet at polka dot cafe" is none either.
 */
const WRITTEN_EMAIL = writtenEmail();
/** Seven digits or more, of any script, with what people write between the digits of a phone number. */
const LONG_NUMBER = /\+?\(?\p{Nd}(?:[\s()./_*~|\p{Pd}\u2212\u00B7\u2022]{0,5}\p{Nd}){6,}/gu;

/** Not one inside a link, as in "profile.php?id=100". */
const QUESTION_MARK = /[?\u061F](?![\w=&])/;
const BEGINS_AS_QUESTION =
  /^(?:(?:hi|hello|hey)\b[^\p{L}\p{N}]*)?(?:what|when|where|which|who|whom|whose|why|how|can|could|do|does|did|is|are|was|were|will|would|should|may|has|have|any)\b/iu;

/**
 * What may be stored of a message that nothing covered, or undefined if it does not read as a question or says nothing
 * by itself. Links, email addresses and long numbers are masked first, before anything is cut. The ID is the same for
 * the same words.
 */
export function toUnansweredQuestion(message: string): { id: string; question: string } | undefined {
  const text = message.normalize("NFKC").replace(INVISIBLE, "").replace(SPACES, " ").trim();
  const masked = text
    .replace(LINK, LINK_PLACEHOLDER)
    .replace(EMAIL, EMAIL_PLACEHOLDER)
    .replace(SPACED_EMAIL, EMAIL_PLACEHOLDER)
    .replace(WRITTEN_EMAIL, EMAIL_PLACEHOLDER)
    .replace(LONG_NUMBER, NUMBER_PLACEHOLDER);
  // With something masked, "Can you call Ada at [number]" is a wish for contact and holds a name.
  const isQuestion = QUESTION_MARK.test(masked) || (masked === text && BEGINS_AS_QUESTION.test(masked));
  if (!isQuestion) return undefined;

  // Cut before its words are looked at, because the text can be far longer than the message.
  const question = cut(masked);
  if (questionWords(question.replace(PLACEHOLDERS, " ")).length === 0) return undefined;
  const id = createHash("sha256").update(wordsOf(question).join(" ")).digest("hex").slice(0, ID_CHARACTERS);
  return { id, question };
}

/** Leaves no half of a placeholder, or of a character that takes two, such as an emoji. */
function cut(masked: string): string {
  if (masked.length <= MAX_QUESTION_CHARACTERS) return masked;
  return masked
    .slice(0, MAX_QUESTION_CHARACTERS)
    .replace(/[\uD800-\uDBFF]$/, "")
    .replace(PART_OF_PLACEHOLDER, "")
    .trimEnd();
}

function writtenEmail(): RegExp {
  const label = String.raw`[\p{L}\p{N}_%+-]{1,63}`;
  // Tried once a word, and not again at each of its letters.
  const wordStart = String.raw`(?<![\p{L}\p{N}_%+-])`;
  const inBrackets = (word: string) => String.raw` ?[(\[{] ?${word} ?[)\]}] ?`;
  const dotWord = `(?:${inBrackets("dot")}| dot )`;
  const dot = String.raw`(?:\.|${dotWord})`;
  const wordEnd = String.raw`(?![\p{L}\p{N}_])`;
  const local = `(?:${label}${dot}){0,3}${label}`;
  // With "dot", or with a digit or a sign inside. Not one that begins with a digit, such as "7pm".
  const clearLocal = String.raw`(?:(?:${label}${dot}){1,3}${label}|\p{L}[\p{L}-]{0,61}[\p{N}_%+][\p{L}\p{N}_%+-]{0,62})`;
  const hostUpTo = (ending: string) => ` at ${label}(?:${dot}${label}){0,3}${dotWord}(?:${ending})${wordEnd}`;
  const forms = [
    `${local}${inBrackets("at")}${label}(?:${dot}${label}){1,4}`,
    `${local}${hostUpTo(WRITTEN_ENDINGS)}`,
    `${clearLocal}${hostUpTo(String.raw`\p{L}{2,63}`)}`,
  ];
  return new RegExp(`${wordStart}(?:${forms.join("|")})`, "giu");
}
