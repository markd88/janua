import { expect, it } from "vitest";
import { isCoveredByBusinessInfo } from "../src/knowledge/business-info-match-util.js";
import type { BusinessInfo } from "../src/knowledge/knowledge-types.js";

const info: BusinessInfo = {
  businessName: "Glow Spa",
  phone: "555-0100",
  email: "",
  address: "1 Main St",
  storeHours: "Mon-Fri 9-5",
  services: "massage, facial",
  customFields: { parking: "Free behind the house", wifi: " " },
};

it.each([
  "When do you close?",
  "What are your opening hours?",
  "Are you open on Sunday?",
  "What days are you open?",
  "How late are you open?",
  "Do you work on Sunday?",
  "When are you available?",
  "What's your phone number?",
  "Where are you located?",
  "What services do you offer?",
  "How do I contact you?",
  "Is there parking?",
])("covers %s", (question) => expect(isCoveredByBusinessInfo(question, info)).toBe(true));

it.each([
  "Are you open on Christmas?",
  "Do you offer hot stone massage?",
  "How much is a massage?",
  "Hi, how much is a massage?",
  "What is your email address?",
  "Do you ship to Canada?",
  "Can I bring my dog?",
  "Is there wifi?",
])("does not cover %s", (question) => expect(isCoveredByBusinessInfo(question, info)).toBe(false));
