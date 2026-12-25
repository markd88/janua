import { afterEach, expect, it, vi } from "vitest";
import { toUnansweredQuestion } from "../src/insight/unanswered-question-util.js";
import * as questionWordsUtil from "../src/knowledge/question-words-util.js";

vi.mock("../src/knowledge/question-words-util.js", { spy: true });

afterEach(() => {
  vi.clearAllMocks();
});

it.each([
  ["Can you send the menu to ada@example.com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada.l+spa@mail.example.co.uk?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada＠example.com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada@@example.com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada @ example.com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to (ada@example.com)?", "Can you send the menu to [email])?"],
  ["Can you call +1 (555) 010-1234 today?", "Can you call [number] today?"],
  ["Can you call +1 (555) - 010 - 1234 today?", "Can you call [number] today?"],
  ["Can you call 555.010.1234?", "Can you call [number]?"],
  ["Can you call 555·010·1234?", "Can you call [number]?"],
  ["Can you call 0044 20 7946 0958?", "Can you call [number]?"],
  ["Can you call 555–010–1234?", "Can you call [number]?"],
  ["Can you call 555\u2011010\u20111234?", "Can you call [number]?"],
  ["Can you call 555\u200b010\u200b1234?", "Can you call [number]?"],
  ["Can you call \u202a+1 555 010 1234\u202c?", "Can you call [number]?"],
  ["Can you call 555     010\n1234?", "Can you call [number]?"],
  ["Can you call tel5550101234now?", "Can you call tel[number]now?"],
  ["Can you call 555_010_1234?", "Can you call [number]?"],
  ["Can you call 555*010*1234?", "Can you call [number]?"],
  ["Can you call 555~010~1234?", "Can you call [number]?"],
  ["Can you call 555 | 010 | 1234?", "Can you call [number]?"],
  [
    "Can you call 5\uFE0F\u20E35\uFE0F\u20E35\uFE0F\u20E3 0\u20E31\u20E30\u20E3 1\u20E32\u20E33\u20E34\u20E3?",
    "Can you call [number]?",
  ],
  ["Can you send the menu to ada(at)example.com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada [at] example [dot] com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada at example dot com?", "Can you send the menu to [email]?"],
  ["Can you send the menu to Ada.Park (AT) mail.example (dot) co (dot) uk?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada dot park at example dot com?", "Can you send the menu to [email]?"],
  ["Is https://shop.example/item?id=3&size=m in stock?", "Is [link] in stock?"],
  ["Is (www.shop.example/item) in stock?", "Is ([link]) in stock?"],
  ["Is facebook.com/ada.park your page?", "Is [link] your page?"],
  ["Is mail.shop.co.uk/ada your page?", "Is [link] your page?"],
  // Short links and newer endings.
  ["Is Ada at bit.ly/abc ?", "Is Ada at [link] ?"],
  ["Is fb.gg/ada your page?", "Is [link] your page?"],
  ["Is ada.xyz/me your page?", "Is [link] your page?"],
  ["Is linktr.ee/ada your page?", "Is [link] your page?"],
  ["Is ada.link/me your page?", "Is [link] your page?"],
  ["Is tinyurl.page/ada your page?", "Is [link] your page?"],
  ["Is amzn.to/ada your page?", "Is [link] your page?"],
  // With a scheme or "www.", whatever the ending.
  ["Is http://intranet.museum/ada your page?", "Is [link] your page?"],
  ["Is www.ada.museum your page?", "Is [link] your page?"],
  // The name before "at" can only be a mailbox, whatever the ending.
  ["Can you send the menu to ada_park at example dot museum?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada dot park at example dot museum?", "Can you send the menu to [email]?"],
  ["Can you send the menu to ada84 at example dot museum?", "Can you send the menu to [email]?"],
  ["Do you ship to https://ada@shop.example/?", "Do you ship to [link]?"],
  ["Is ５５５０１０１２３４ your number?", "Is [number] your number?"],
  // A number of seven digits is hidden whatever it is, also a date.
  ["Is order 12345678 on its way?", "Is order [number] on its way?"],
  ["Is 12/24/2026 a holiday?", "Is [number] a holiday?"],
  ["Do you have rooms for 1000-2000 guests?", "Do you have rooms for [number] guests?"],
])("masks %j", (message, question) => expect(toUnansweredQuestion(message)?.question).toBe(question));

it.each([
  "Where is order #12345?",
  "Does the $1,250.00 package include lunch?",
  "Is December 24, 2026 a holiday?",
  "Do you ship @ noon?",
  "Do you ship to 1234 Main Street, apartment 56?",
  "Do you ship 1,250,000 parcels?",
  "Is the pool heated 9:00-17:00?",
  "Is the pool heated 9:00-17:00, 18:00-20:00?",
  "Can I pay at shop.example?",
  "Is there a red dot at the door?",
  "Do you sell and/or repair bikes?",
  "Is support available 24/7?",
  "Can we meet at polka dot cafe?",
  "Can we meet at polka dot page?",
  "Can you look at the dot to see if it is red?",
  "Can you look at the dot link?",
  "Do you have a table at 7 dot 30?",
  "Is there a table for 4 at polka dot cafe?",
  "Can we come 7pm at polka dot cafe?",
  "Do you use node.js/react?",
  "Is Dr.Smith/Jones in?",
  // Known limits, which docs/using-janua.md names.
  "Is ada.dev your page?",
  "Is example.museum/ada your page?",
  "Can you call 555,010,1234?",
])("masks nothing in %s", (message) => expect(toUnansweredQuestion(message)?.question).toBe(message));

it.each([
  "My name is Ada",
  "I have back pain",
  "hello",
  "How much is it?",
  "Can you call Ada at 555 010 1234",
  "ada@example.com?",
  // Nothing is left to look for without the address.
  "Can you write to ada@example.com?",
  // The question mark is part of the address.
  "I am Ada Park, see https://facebook.com/profile.php?id=100",
  "I am Ada Park, see facebook.com/profile.php?id=100",
  "I am Ada Park, see profile.php?id=100",
  "I am Ada Park, my page is index?=ada and index?&ada",
])("does not store %s", (message) => expect(toUnansweredQuestion(message)).toBeUndefined());

it.each(["Hi, do you ship to Canada", "hello! What's the refund policy", "هل يوجد توصيل؟", "送货到加拿大吗？"])(
  "stores %s",
  (message) => expect(toUnansweredQuestion(message)).toBeDefined(),
);

it("gives the same question the same ID, however it is written", () => {
  const { id } = toUnansweredQuestion("Do you ship to Canada?")!;
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  expect(toUnansweredQuestion("  do you ship\nto CANADA")?.id).toBe(id);
  expect(toUnansweredQuestion("Do you ship to Mexico?")?.id).not.toBe(id);
});

it("masks before it cuts to 300 characters", () => {
  const question = toUnansweredQuestion(`Do you ship ${"far ".repeat(70)}to ada.lovelace@example.com?`)!.question;
  expect(question.length).toBeLessThanOrEqual(300);
  expect(question).not.toContain("ada");
});

it("does not leave half of a placeholder", () => {
  const { question } = toUnansweredQuestion(`Do you ship? ${"x".repeat(284)} ada@example.com`)!;
  expect(question).toBe(`Do you ship? ${"x".repeat(284)}`);
});

it("does not cut a character in half", () => {
  const { question } = toUnansweredQuestion(`Do you ship? ${"x".repeat(286)}😀😀`)!;
  expect(question).toBe(`Do you ship? ${"x".repeat(286)}`);
});

it.each([
  ["㌖", "six letters each"],
  ["\uFDFA", "18 characters each"],
])("looks for words in the 300 characters that it stores only: %s, %s", (character) => {
  const start = "Do you ship to Canada? ";
  const message = start + character.repeat(4_000 - start.length);
  const startedAt = performance.now();

  expect(toUnansweredQuestion(message)?.question).toHaveLength(300);

  const { questionWords } = vi.mocked(questionWordsUtil);
  expect(questionWords).toHaveBeenCalledTimes(1);
  expect(questionWords.mock.calls[0][0].length).toBeLessThanOrEqual(300);
  // Far above what it needs. The length above does not depend on the machine.
  expect(performance.now() - startedAt).toBeLessThan(1_000);
});
