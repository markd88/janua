import { describe, expect, it } from "vitest";
import { chunkText, sectionsFromPlainText } from "../src/knowledge/chunk-text.js";

/** A sentence of 100 characters that differs from the others. */
const sentence = (index: number) => `Sentence ${String(index).padStart(2, "0")} ${"a".repeat(87)}.`;

describe("chunkText", () => {
  it("keeps a short section as one passage with its heading and page title", () => {
    expect(
      chunkText({
        pageTitle: "Price list",
        pageUrl: "https://spa.example/prices",
        sections: [{ heading: "Massage", text: "A massage costs $80." }],
      }),
    ).toEqual([
      {
        pageTitle: "Price list",
        pageUrl: "https://spa.example/prices",
        heading: "Massage",
        content: "A massage costs $80.",
      },
    ]);
  });

  it("splits a long section at paragraph ends", () => {
    const paragraphs = Array.from({ length: 6 }, (_, index) => `${index}${"b".repeat(498)}.`);

    const passages = chunkText({ pageTitle: "T", sections: [{ heading: "H", text: paragraphs.join("\n\n") }] });

    expect(passages.map((passage) => passage.content)).toEqual([
      `${paragraphs[0]}\n\n${paragraphs[1]}`,
      `${paragraphs[2]}\n\n${paragraphs[3]}`,
      `${paragraphs[4]}\n\n${paragraphs[5]}`,
    ]);
    expect(passages.every((passage) => passage.heading === "H")).toBe(true);
  });

  it("splits a long paragraph at sentence ends", () => {
    const paragraph = Array.from({ length: 30 }, (_, index) => sentence(index)).join(" ");

    const passages = chunkText({ pageTitle: "T", sections: [{ heading: "", text: paragraph }] });

    expect(passages.length).toBeGreaterThan(1);
    for (const passage of passages) {
      expect(passage.content.length).toBeLessThanOrEqual(1_200);
      expect(passage.content).toMatch(/^Sentence \d\d a+\./);
      expect(passage.content.endsWith(".")).toBe(true);
    }
    expect(passages.map((passage) => passage.content).join(" ")).toBe(paragraph);
  });

  it("splits a long list without full stops at line ends", () => {
    const lines = Array.from({ length: 100 }, (_, index) => `Treatment number ${index} costs $${index}`);

    const passages = chunkText({ pageTitle: "T", sections: [{ heading: "", text: lines.join("\n") }] });

    expect(passages.map((passage) => passage.content).join("\n")).toBe(lines.join("\n"));
  });

  it("cuts a sentence that is longer than a passage", () => {
    const passages = chunkText({ pageTitle: "T", sections: [{ heading: "", text: "word ".repeat(600) }] });

    expect(passages.length).toBeGreaterThan(1);
    expect(passages.every((passage) => passage.content.length <= 1_200)).toBe(true);
    expect(chunkText({ pageTitle: "T", sections: [{ heading: "", text: "x".repeat(3_000) }] })).not.toEqual([]);
  });

  it("returns identical passages once, and keeps the same text under another heading", () => {
    const passages = chunkText({
      pageTitle: "T",
      sections: [
        { heading: "Massage", text: "Costs $80." },
        { heading: "Massage", text: "Costs $80." },
        { heading: "Facial", text: "Costs $80." },
      ],
    });

    expect(passages.map((passage) => passage.heading)).toEqual(["Massage", "Facial"]);
  });

  it("returns nothing for empty input", () => {
    expect(chunkText({ pageTitle: "T", sections: [] })).toEqual([]);
    expect(chunkText({ pageTitle: "T", sections: [{ heading: "Empty", text: " \n\n " }] })).toEqual([]);
  });
});

describe("sectionsFromPlainText", () => {
  it("starts a section at a line beginning with #", () => {
    expect(sectionsFromPlainText("Welcome.\r\n# Prices\r\nMassage $80.\r\n## Hours\r\nDaily.")).toEqual([
      { heading: "", text: "Welcome." },
      { heading: "Prices", text: "Massage $80." },
      { heading: "Hours", text: "Daily." },
    ]);
  });

  it("gives no section for empty text", () => {
    expect(sectionsFromPlainText("  \n ")).toEqual([]);
  });
});
