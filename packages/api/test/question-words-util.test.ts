import { expect, it } from "vitest";
import { questionWords } from "../src/knowledge/question-words-util.js";

it.each([
  ["Don't you ship?", ["ship"]],
  ["Shouldn’t parcels arrive?", ["parcels", "arrive"]],
  ["Why isn`t parking free?", ["parking", "free"]],
  ["Let's see the massage's price", ["see", "massage", "price"]],
])("leaves out negations and common words of %s", (question, words) => expect(questionWords(question)).toEqual(words));

it("does not take longer and longer for a word that never ends", () => {
  const startedAt = performance.now();

  expect(questionWords("キ".repeat(24_000))).toHaveLength(1);

  // It takes about a millisecond. With a search that is quadratic it is seconds.
  expect(performance.now() - startedAt).toBeLessThan(500);
});
