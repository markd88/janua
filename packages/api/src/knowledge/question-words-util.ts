/** Common words that say nothing about what a question is about. */
const STOP_WORDS = new Set(
  (
    "about all and any are been but can could did does for from get had has have here how its much many not our " +
    "some that the their them there these they this those was were what when where which who why will with would " +
    "you your " +
    // Greetings and filler.
    "best bye cannot day dont good great hello help hey know let like lot love make need nice okay perfect " +
    "please should sure tell thank thanks time want write yes"
  ).split(" "),
);

/** On their own, these times say something, as in "evening appointments" and "open at the weekend". */
const GREETINGS = /\b(good|great|nice)\s+(morning|afternoon|evening|night|weekend)\b/gi;

/**
 * Such as "don't". Of others, such as "let's" and "massage's", the word before the apostrophe is looked at. The limit keeps
 * the search linear in a text without spaces, which a visitor can send.
 */
const NEGATIONS = /\p{L}{1,20}n['`\u2018\u2019\u2032]t(?!\p{L})/giu;

/** Endings such as "s" and "ing". */
const MAX_ENDING_CHARACTERS = 3;
const MIN_STEM_CHARACTERS = 4;

/** Every word of a text, in lower case. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether two words are equal, or one is the other with a short ending, such as "price" and "prices". */
export function isSameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return (
    shorter.length >= MIN_STEM_CHARACTERS &&
    longer.length - shorter.length <= MAX_ENDING_CHARACTERS &&
    longer.startsWith(shorter)
  );
}

/**
 * The words of a question that a search by words looks for: three characters or more, common words, greetings and
 * negations aside.
 */
export function questionWords(question: string): string[] {
  return [
    ...new Set(
      wordsOf(question.replace(GREETINGS, " ").replace(NEGATIONS, " ")).filter(
        (word) => word.length >= 3 && !STOP_WORDS.has(word),
      ),
    ),
  ];
}

/**
 * Whether a text is about what was asked, rather than sharing a word by chance: it holds two different words of the
 * question, or the only one there is. `places` has an entry for each word of the question, which says where the text
 * holds it. Words found in the same place are forms of one word, such as "price" and "prices".
 */
export function isStrongMatch(places: string[][]): boolean {
  const [first, ...others] = places.filter((found) => found.length > 0);
  if (!first) return false;
  const holdsAll = others.length + 1 === places.length;
  return holdsAll || others.some((found) => !found.some((place) => first.includes(place)));
}
