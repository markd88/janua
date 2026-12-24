/** The texts of a small business, by name. Short, because each word counts in the fake embedding model. */
export const BUSINESS_TEXTS: Record<string, string> = {
  Prices: "Massage 80 dollars, facial 60 dollars.",
  Hours: "Monday to Saturday from ten to seven.",
  Address: "123 Wellness Street, next to the harbor.",
  Parking: "Free spots behind the building.",
  Cancellation: "Tell us one day ahead, or half is charged.",
  "Gift cards": "Any value, by email.",
  Story: "Anna founded the salon with her puppy after years as nurse in Boston and Chicago.",
};

/** What visitors ask, and the names of the texts that must be found, in any order. Nothing else may be found. */
export const RETRIEVAL_QUESTIONS: Array<{ question: string; finds: string[] }> = [
  // In other words than the text.
  { question: "how much", finds: ["Prices"] },
  { question: "How much is it?", finds: ["Prices"] },
  { question: "What are your fees?", finds: ["Prices"] },
  { question: "Is it expensive?", finds: ["Prices"] },
  { question: "When do you close?", finds: ["Hours"] },
  { question: "Are you open today?", finds: ["Hours"] },
  { question: "Where are you?", finds: ["Address"] },
  { question: "Can you give me directions?", finds: ["Address"] },
  { question: "Is there a garage?", finds: ["Parking"] },
  { question: "I have to reschedule", finds: ["Cancellation"] },
  { question: "Do you sell vouchers?", finds: ["Gift cards"] },
  // In the same words.
  { question: "Do you do a facial?", finds: ["Prices"] },
  { question: "Are you near the harbor?", finds: ["Address"] },
  // About two of the texts.
  { question: "How much is a gift?", finds: ["Prices", "Gift cards"] },
  // Greetings, and questions about something else.
  { question: "hello", finds: [] },
  { question: "Good morning!", finds: [] },
  { question: "thanks", finds: [] },
  { question: "what is the capital of France", finds: [] },
  { question: "Who won the football match?", finds: [] },
  { question: "Write me a poem about autumn", finds: [] },
  // One thing in common with a text, among others that are not: under the threshold.
  { question: "How much does a surfboard with fins and wax cost in Hawaii?", finds: [] },
  // The story mentions a puppy in passing: just under the threshold.
  { question: "Dogs?", finds: [] },
  { question: "Where can penguins and polar bears live together?", finds: [] },
];
