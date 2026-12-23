import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { createKnowledgeService } from "../src/knowledge/knowledge-service.js";
import { DEMO_BUSINESS_INFO, DEMO_QA_PAIR, type PassageDraft } from "../src/knowledge/knowledge-types.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createRetrievalService } from "../src/knowledge/retrieval-service.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
import { createSourceService } from "../src/knowledge/source-service.js";

/** The knowledge services on an empty database. */
function setUp() {
  const db = openDatabase(":memory:");
  const knowledgeDao = createKnowledgeDao(db);
  const sourceDao = createSourceDao(db);
  const passageDao = createPassageDao(db);
  const retrievalService = createRetrievalService({ knowledgeDao, passageDao });
  return {
    sourceDao,
    passageDao,
    retrievalService,
    sourceService: createSourceService({ sourceDao, passageDao }),
    knowledgeService: createKnowledgeService({
      businessInfoDao: createBusinessInfoDao(db),
      knowledgeDao,
      sourceDao,
      passageDao,
      retrievalService,
    }),
  };
}

/** A text source about prices and two FAQs. */
function setUpSpa() {
  const spa = setUp();
  spa.sourceService.add({
    type: "text",
    name: "Price list",
    text: "# Massage\nA massage costs $80.\n\n# Facial\nA facial costs $60.",
  });
  spa.knowledgeService.createQaPair({ question: "Do you have parking?", answer: "Yes, behind the spa.", tags: [] });
  spa.knowledgeService.createQaPair({ question: "Are pets welcome?", answer: "Only guide dogs.", tags: [] });
  return spa;
}

/** Adds FAQs one by one, apart in time, so that the last is the most recently changed. */
async function addFaqs(knowledgeService: ReturnType<typeof setUp>["knowledgeService"], faqs: Array<[string, string]>) {
  for (const [question, answer] of faqs) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    knowledgeService.createQaPair({ question, answer, tags: [] });
  }
}

function faqQuestions(context: { sources: Array<{ type: string; question?: string }> }) {
  return context.sources.flatMap((source) => (source.type === "qa" ? [source.question] : []));
}

describe("search", () => {
  it("finds the passage that shares a word with the question", async () => {
    const { retrievalService } = setUpSpa();

    const { items, matched } = await retrievalService.search("how much is a massage");

    expect(matched).toBe(true);
    expect(items).toMatchObject([
      { kind: "passage", passage: { heading: "Massage" }, source: { type: "text", name: "Price list" } },
    ]);
  });

  it("finds a passage that has the word in another form", async () => {
    const { retrievalService, sourceService } = setUp();
    sourceService.add({ type: "text", name: "Notes", text: "Our prices are on the wall." });

    const { items } = await retrievalService.search("price");

    expect(items).toMatchObject([{ kind: "passage", passage: { content: "Our prices are on the wall." } }]);
  });

  it.each(["hello there", "what is the capital of France", "??"])("finds nothing for %j", async (question) => {
    const { retrievalService } = setUpSpa();

    expect(await retrievalService.search(question)).toEqual({ items: [], matched: false });
  });

  it.each(["good morning", "Good evening, I want to know", "please tell me, I need to know"])(
    "takes %j for a greeting or filler, which finds nothing",
    async (question) => {
      const { retrievalService, sourceService } = setUp();
      sourceService.add({
        type: "text",
        name: "Notes",
        text: "We are open every morning and evening. Good to know: tell us what you want or need, please.",
      });

      expect(await retrievalService.search(question)).toEqual({ items: [], matched: false });
    },
  );

  it("reads quotes and search operators in a question as words", async () => {
    const { retrievalService } = setUpSpa();

    const { items } = await retrievalService.search('massage" OR NEAR( * heading:');

    expect(items).toHaveLength(1);
  });

  it("puts an FAQ before a passage that matches equally well", async () => {
    const { retrievalService, knowledgeService } = setUpSpa();
    knowledgeService.createQaPair({ question: "Is a massage relaxing?", answer: "Very.", tags: [] });

    const { items } = await retrievalService.search("massage");

    expect(items.map((item) => item.kind)).toEqual(["faq", "passage"]);
  });

  it("gives at most three passages of one page, and of one text", async () => {
    const { retrievalService, sourceDao, passageDao, sourceService } = setUp();
    const website = sourceDao.create({ type: "website", name: "spa", url: "https://spa.example", status: "ready" });
    const draft = (page: string, index: number): PassageDraft => ({
      pageUrl: `https://spa.example/${page}`,
      pageTitle: page,
      heading: "",
      content: `Sauna ${index}`,
    });
    passageDao.replaceForSource(website.id, [
      ...[1, 2, 3, 4].map((index) => draft("a", index)),
      ...[1, 2].map((index) => draft("b", index)),
    ]);
    sourceService.add({ type: "text", name: "Notes", text: "# 1\nSauna\n# 2\nSauna\n# 3\nSauna\n# 4\nSauna" });

    const { items } = await retrievalService.search("sauna");

    const pages = items.map((item) => item.kind === "passage" && item.passage.pageTitle).sort();
    expect(pages).toEqual(["Notes", "Notes", "Notes", "a", "a", "a", "b", "b"]);
  });
});

describe("buildContext", () => {
  it("puts the found passages after the FAQs, headed by their page title, and lists their sources", async () => {
    const { knowledgeService } = setUpSpa();
    knowledgeService.createQaPair({ question: "Is a massage relaxing?", answer: "Very.", tags: [] });

    const { context, matched } = await knowledgeService.buildContext("massage and facial");

    expect(matched).toBe(true);
    expect(context.promptPart).toContain("Q: Is a massage relaxing?\nA: Very.");
    expect(context.promptPart).toContain("Page: Price list — Massage\nA massage costs $80.");
    expect(context.promptPart.indexOf("Page: ")).toBeGreaterThan(context.promptPart.indexOf("Q: "));
    expect(context.sources.filter((source) => source.type === "text")).toEqual([{ type: "text", name: "Price list" }]);
  });

  it("lists each page of a website once", async () => {
    const { knowledgeService, sourceDao, passageDao } = setUp();
    const website = sourceDao.create({ type: "website", name: "spa", url: "https://spa.example", status: "ready" });
    const page = { pageUrl: "https://spa.example/sauna", pageTitle: "Sauna", heading: "" };
    passageDao.replaceForSource(website.id, [
      { ...page, content: "The sauna is hot." },
      { ...page, content: "The sauna is large." },
    ]);

    const { context } = await knowledgeService.buildContext("sauna");

    expect(context.promptPart).toContain("Page: Sauna\nThe sauna is hot.");
    expect(context.sources.filter((source) => source.type === "page")).toEqual([
      { type: "page", url: "https://spa.example/sauna", title: "Sauna" },
    ]);
  });

  it("still holds the FAQs that did not match, after those that did", async () => {
    const { knowledgeService } = setUp();
    knowledgeService.createQaPair({ question: "Are pets welcome?", answer: "Only guide dogs.", tags: [] });
    await new Promise((resolve) => setTimeout(resolve, 2));
    knowledgeService.createQaPair({ question: "Do you have parking?", answer: "Yes.", tags: [] });

    const { context, matched } = await knowledgeService.buildContext("pets");

    expect(matched).toBe(true);
    expect(context.sources.flatMap((source) => (source.type === "qa" ? [source.question] : []))).toEqual([
      "Are pets welcome?",
      "Do you have parking?",
    ]);
    expect(context.promptPart.indexOf("parking")).toBeGreaterThan(context.promptPart.indexOf("pets welcome"));
  });

  it("fills with at most 4,000 characters of FAQs that did not match", async () => {
    const { knowledgeService } = setUp();
    const long = "x".repeat(900);
    await addFaqs(knowledgeService, [
      ["sauna", long],
      ["one", long],
      ["two", long],
      ["three", long],
      ["four", long],
      ["five", long],
    ]);

    const { context } = await knowledgeService.buildContext("sauna");

    expect(faqQuestions(context)).toEqual(["sauna", "five", "four", "three", "two"]);
  });

  it("tries the shorter FAQs after one that does not fit in the fill", async () => {
    const { knowledgeService } = setUp();
    await addFaqs(knowledgeService, [
      ["older", "Short."],
      ["long", "x".repeat(4_500)],
      ["newer", "Short."],
    ]);

    const { context } = await knowledgeService.buildContext("hello there");

    expect(faqQuestions(context)).toEqual(["newer", "older"]);
  });

  it("has the right FAQ of eight for a question that shares no word with it", async () => {
    const { knowledgeService } = setUp();
    await addFaqs(knowledgeService, [
      ["Are pets welcome?", `Yes, in the garden. ${"a".repeat(360)}`],
      ...Array.from({ length: 7 }, (_, index): [string, string] => [`Topic ${index}`, "b".repeat(380)]),
    ]);

    const { context, matched } = await knowledgeService.buildContext("can I bring my dog?");

    expect(matched).toBe(false);
    expect(context.promptPart).toContain("Q: Are pets welcome?");
  });

  it("puts the FAQs that did not match after the matching FAQs and passages", async () => {
    const { knowledgeService, sourceService } = setUp();
    sourceService.add({ type: "text", name: "Notes", text: "The sauna is hot." });
    await addFaqs(knowledgeService, [
      ["Do you have parking?", "Yes."],
      ["Is there a sauna?", "Yes."],
    ]);

    const { context } = await knowledgeService.buildContext("sauna");

    expect(context.sources.filter((source) => source.type !== "business_info")).toMatchObject([
      { type: "qa", question: "Is there a sauna?" },
      { type: "text", name: "Notes" },
      { type: "qa", question: "Do you have parking?" },
    ]);
    expect(context.promptPart).toMatch(/Q: Is there a sauna\?[^]*Page: Notes[^]*Q&A:\n\nQ: Do you have parking\?/);
  });

  it("holds the most recently changed FAQs, and no passage, when nothing matches", async () => {
    const { knowledgeService, sourceService } = setUp();
    sourceService.add({ type: "text", name: "Price list", text: "A massage costs $80." });
    knowledgeService.setBusinessInfo({ ...DEMO_BUSINESS_INFO, businessName: "Northern Harbor" });
    await addFaqs(knowledgeService, [
      ["Do you have parking?", "Yes."],
      ["Are pets welcome?", "Only guide dogs."],
      ["oldest", "x".repeat(1_900)],
      ["middle", "x".repeat(1_900)],
      ["newest", "x".repeat(1_900)],
    ]);

    const { context, matched, qaPairs } = await knowledgeService.buildContext("hello there");

    expect(matched).toBe(false);
    expect(qaPairs).toHaveLength(5);
    expect(faqQuestions(context)).toEqual(["newest", "middle", "Are pets welcome?", "Do you have parking?"]);
    expect(context.promptPart).toContain("Business Info:");
    expect(context.promptPart).not.toContain("Page: ");
    expect(context.sources.some((source) => source.type === "text" || source.type === "page")).toBe(false);
  });

  it("never exceeds 8,000 characters, business info included", async () => {
    const { knowledgeService, sourceService } = setUp();
    knowledgeService.setBusinessInfo({ ...DEMO_BUSINESS_INFO, services: "s".repeat(4_000) });
    knowledgeService.createQaPair({ question: "sauna", answer: "x".repeat(3_000), tags: [] });
    const paragraphs = Array.from({ length: 3 }, (_, index) => `sauna ${index} ${"y".repeat(1_100)}`);
    sourceService.add({ type: "text", name: "Long", text: paragraphs.join("\n\n") });

    const { context } = await knowledgeService.buildContext("sauna");

    expect(context.promptPart.length).toBeLessThanOrEqual(8_000);
    expect(context.promptPart).toContain("Q: sauna");
    expect(context.sources.some((source) => source.type === "text")).toBe(false);
  });

  // The merchant with only FAQs: every FAQ is still given, those that match first.
  it.each([
    ["hello", ["Do you sell gift cards?", "Are pets welcome?", "Do you have parking?", "What services do you offer?"]],
    [
      "Is there parking?",
      ["Do you have parking?", "Do you sell gift cards?", "Are pets welcome?", "What services do you offer?"],
    ],
    [
      "What services do you offer?",
      ["What services do you offer?", "Do you sell gift cards?", "Are pets welcome?", "Do you have parking?"],
    ],
  ])("gives a merchant without sources every FAQ for %j", async (question, expected) => {
    const { knowledgeService } = setUp();
    knowledgeService.ensureDemoContent();
    await addFaqs(knowledgeService, [
      ["Do you have parking?", "Yes."],
      ["Are pets welcome?", "Only guide dogs."],
      ["Do you sell gift cards?", "Yes."],
    ]);

    const { context } = await knowledgeService.buildContext(question);

    expect(faqQuestions(context)).toEqual(expected);
  });

  it("ranks FAQs by the words they share with the question, then by recency", async () => {
    const { knowledgeService } = setUp();
    const add = async (question: string, answer: string) => {
      knowledgeService.createQaPair({ question, answer, tags: [] });
      await new Promise((resolve) => setTimeout(resolve, 2));
    };
    await add("massage prices", "On the list.");
    await add("massage", "Yes.");
    await add("facial", "Yes.");

    const { context } = await knowledgeService.buildContext("What are the massage prices?");

    expect(context.sources.flatMap((source) => (source.type === "qa" ? [source.question] : []))).toEqual([
      "massage prices",
      "massage",
      // Did not match, so it follows.
      "facial",
    ]);
  });
});

/** Website pages with one passage each. No crawler exists yet, so the rows are written through the DAOs. */
function addWebsite({ sourceDao, passageDao }: ReturnType<typeof setUp>, titles: string[]) {
  const { id } = sourceDao.create({ type: "website", name: "spa.example", status: "ready" });
  passageDao.replaceForSource(
    id,
    titles.map((pageTitle, index) => ({
      pageUrl: `https://spa.example/${index}`,
      pageTitle,
      heading: "",
      content: `Page ${index}`,
    })),
  );
}

describe("buildContext with the demo business", () => {
  const addNotes = ({ sourceService }: ReturnType<typeof setUp>) =>
    sourceService.add({ type: "text", name: "Notes", text: "A sauna costs $20." });

  function setUpDemo() {
    const demo = setUp();
    demo.knowledgeService.ensureDemoContent();
    return demo;
  }

  it("has the demo in the prompt while there is no source", async () => {
    const { knowledgeService } = setUpDemo();

    const result = await knowledgeService.buildContext("What services do you offer?");

    expect(result.demoLeftOut).toBe(false);
    expect(result.matched).toBe(true);
    expect(result.businessInfo).toEqual(DEMO_BUSINESS_INFO);
    expect(result.context.promptPart).toContain(DEMO_BUSINESS_INFO.phone);
    expect(result.context.promptPart).toContain(DEMO_QA_PAIR.answer);
  });

  it.each([
    ["none is stored", false],
    ["the demo was saved unchanged", true],
  ])("leaves the demo out once a source has passages, when %s", async (_, saved) => {
    const demo = setUpDemo();
    if (saved) demo.knowledgeService.setBusinessInfo(DEMO_BUSINESS_INFO);
    addNotes(demo);

    const result = await demo.knowledgeService.buildContext("What services do you offer?");

    expect(result.demoLeftOut).toBe(true);
    // Only the demo FAQ matches the message, and it is left out, so nothing was found.
    expect(result.matched).toBe(false);
    expect(result.qaPairs).toEqual([]);
    expect(Object.values(result.businessInfo).filter((value) => typeof value === "string" && value)).toEqual([]);
    expect(result.context).toEqual({ promptPart: "", sources: [] });
    // Nothing is deleted.
    expect(demo.knowledgeService.listQaPairs().map((pair) => pair.id)).toEqual([DEMO_QA_PAIR.id]);
  });

  // A website that is being read again, or whose new reading failed, is still answered from its old passages.
  it.each(["waiting", "reading", "failed"] as const)(
    "leaves the demo out for a source that is %s and has passages",
    async (status) => {
      const demo = setUpDemo();
      const { id } = demo.sourceDao.create({ type: "website", name: "spa.example", status });
      demo.passageDao.replaceForSource(id, [
        { pageUrl: "https://spa.example/", pageTitle: "Home", heading: "", content: "A sauna costs $20." },
      ]);

      const result = await demo.knowledgeService.buildContext("sauna");

      expect(result.demoLeftOut).toBe(true);
      expect(result.sourceNames).toEqual(["spa.example"]);
      expect(result.context.promptPart).not.toContain("Janua Spa");
    },
  );

  it("has the demo in the prompt while no source has a passage", async () => {
    const demo = setUpDemo();
    demo.sourceDao.create({ type: "website", name: "spa.example", status: "ready" });

    const result = await demo.knowledgeService.buildContext("sauna");

    expect(result.demoLeftOut).toBe(false);
    expect(result.sourceNames).toEqual([]);
    expect(result.context.promptPart).toContain("Janua Spa");
  });

  it("keeps the FAQs the merchant wrote or changed", async () => {
    const demo = setUpDemo();
    addNotes(demo);
    demo.knowledgeService.createQaPair({ question: "Do you have parking?", answer: "Yes.", tags: [] });
    demo.knowledgeService.updateQaPair(DEMO_QA_PAIR.id, { ...DEMO_QA_PAIR, answer: "Only massages." });

    const { context } = await demo.knowledgeService.buildContext("parking");

    expect(context.promptPart).toContain("Do you have parking?");
    expect(context.promptPart).toContain("Only massages.");
    expect(context.promptPart).not.toContain("Janua Spa");
  });

  it("has the business info in the prompt once the merchant saves their own", async () => {
    const demo = setUpDemo();
    addNotes(demo);
    demo.knowledgeService.setBusinessInfo({ ...DEMO_BUSINESS_INFO, businessName: "Northern Harbor" });

    const result = await demo.knowledgeService.buildContext("sauna");

    expect(result.demoLeftOut).toBe(false);
    expect(result.context.promptPart).toContain("business_name: Northern Harbor");
    expect(result.context.promptPart).toContain(DEMO_QA_PAIR.answer);
  });
});

describe("buildContext for the intent check", () => {
  it("names the sources and at most 30 different page titles of websites", async () => {
    const spa = setUp();
    spa.sourceService.add({ type: "text", name: "Notes", text: "A sauna costs $20." });
    const titles = Array.from({ length: 31 }, (_, index) => `Title ${index}`);
    addWebsite(spa, ["Title 0", ...titles]);

    const { sourceNames, pageTitles } = await spa.knowledgeService.buildContext("hello");

    expect(sourceNames.sort()).toEqual(["Notes", "spa.example"]);
    expect(pageTitles).toEqual(titles.slice(0, 30));
  });

  it("gives the best three passages found, each cut to 200 characters", async () => {
    const { knowledgeService, sourceService } = setUp();
    const paragraph = (index: number) => `# Sauna ${index}\nSauna ${index} ${"y".repeat(300)}`;
    sourceService.add({ type: "text", name: "Notes", text: [1, 2, 3, 4].map(paragraph).join("\n\n") });

    const { foundPassages } = await knowledgeService.buildContext("sauna");

    expect(foundPassages).toHaveLength(3);
    for (const { heading, excerpt } of foundPassages) {
      expect(heading).toMatch(/^Sauna \d$/);
      expect(excerpt).toHaveLength(200);
    }
  });
});
