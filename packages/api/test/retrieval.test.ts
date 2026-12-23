import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { createKnowledgeService } from "../src/knowledge/knowledge-service.js";
import { DEMO_BUSINESS_INFO, type PassageDraft } from "../src/knowledge/knowledge-types.js";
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
    expect(context.sources.at(-1)).toEqual({ type: "text", name: "Price list" });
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

  it("fills with at most 2,000 characters of FAQs that did not match", async () => {
    const { knowledgeService } = setUp();
    for (const name of ["sauna", "oldest", "middle", "newest"]) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      knowledgeService.createQaPair({ question: name, answer: "x".repeat(900), tags: [] });
    }

    const { context } = await knowledgeService.buildContext("sauna");

    expect(context.sources.flatMap((source) => (source.type === "qa" ? [source.question] : []))).toEqual([
      "sauna",
      "newest",
      "middle",
    ]);
  });

  it("holds only the most recently changed FAQs, up to 2,000 characters of them, when nothing matches", async () => {
    const { knowledgeService } = setUpSpa();
    for (const name of ["oldest", "middle", "newest"]) {
      // Apart from the FAQ before it, so that the order by time of change is certain.
      await new Promise((resolve) => setTimeout(resolve, 2));
      knowledgeService.createQaPair({ question: name, answer: "x".repeat(900), tags: [] });
    }

    const { context, matched, qaPairs } = await knowledgeService.buildContext("hello there");

    expect(matched).toBe(false);
    expect(qaPairs).toHaveLength(5);
    expect(context.sources.flatMap((source) => (source.type === "qa" ? [source.question] : []))).toEqual([
      "newest",
      "middle",
    ]);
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

  // The merchant with only FAQs: the questions that the tests of the old word matching asked.
  it.each(["What services do you offer?", "hello", "long policy"])(
    "gives a merchant without sources the demo FAQ as before for %j",
    async (question) => {
      const { knowledgeService } = setUp();
      knowledgeService.ensureDemoContent();

      const { context } = await knowledgeService.buildContext(question);

      expect(context.sources.flatMap((source) => (source.type === "qa" ? [source.id] : []))).toEqual(["qa_demo_1"]);
    },
  );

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
