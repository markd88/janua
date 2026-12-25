import { expect, it } from "vitest";
import { toUnansweredQuestion } from "../src/insight/unanswered-question-util.js";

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
  ["Is ５５５０１０１２３４ your number?", "Is [number] your number?"],
  // A number of seven digits is hidden whatever it is, also a date.
  ["Is order 12345678 on its way?", "Is order [number] on its way?"],
  ["Is 12/24/2026 a holiday?", "Is [number] a holiday?"],
])("masks %j", (message, question) => expect(toUnansweredQuestion(message)?.question).toBe(question));

it.each([
  "Where is order #12345?",
  "Does the $1,250.00 package include lunch?",
  "Is December 24, 2026 a holiday?",
  "Do you ship @ noon?",
  "Do you ship to 1234 Main Street, apartment 56?",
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

it("does not cut a character in half", () => {
  const { question } = toUnansweredQuestion(`Do you ship? ${"x".repeat(286)}😀😀`)!;
  expect(question).toBe(`Do you ship? ${"x".repeat(286)}`);
});
