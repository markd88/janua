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

/** The words of a question that a search by words looks for: three characters or more, common words aside. */
export function questionWords(question: string): string[] {
  const words = question.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}
