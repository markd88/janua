/** Common words that say nothing about what a question is about. */
const STOP_WORDS = new Set(
  (
    "about all and any are been but can could did does for from get had has have here how its much many not our " +
    "some that the their them there these they this those was were what when where which who why will with would " +
    "you your " +
    // Greetings and filler.
    "afternoon evening good hello hey know morning need please tell thank thanks want"
  ).split(" "),
);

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

/** The words of a question that a search by words looks for: three characters or more, common words aside. */
export function questionWords(question: string): string[] {
  return [...new Set(wordsOf(question).filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}
