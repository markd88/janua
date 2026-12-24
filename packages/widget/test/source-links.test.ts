import { describe, expect, it } from "vitest";
import { answerLinks, sourceLinks } from "../src/source-links.js";

const page = (url: string, title = "A page") => ({ type: "page", url, title });

describe("sourceLinks", () => {
  it("keeps the first three distinct pages in order", () => {
    const sources = [
      page("https://example.com/a", "A"),
      page("https://example.com/a", "A"),
      page("http://example.com/b", "B"),
      page("https://example.com/c", "C"),
      page("https://example.com/d", "D"),
    ];
    expect(sourceLinks(sources)).toEqual([
      { url: "https://example.com/a", title: "A" },
      { url: "http://example.com/b", title: "B" },
      { url: "https://example.com/c", title: "C" },
    ]);
  });

  it("drops addresses that are not http or https", () => {
    const sources = [
      page("javascript:alert(1)"),
      page(" JavaScript:alert(1)"),
      page("data:text/html,hi"),
      page("file:///etc/hosts"),
      page("/relative"),
      page(""),
    ];
    expect(sourceLinks(sources)).toEqual([]);
  });

  it("ignores sources that are not pages", () => {
    const sources = [
      { type: "qa", id: "1", question: "Q", url: "https://example.com/q" },
      { type: "business_info", field: "phone" },
      { type: "text", name: "Price list" },
    ];
    expect(sourceLinks(sources)).toEqual([]);
  });

  it("gives none for a malformed event", () => {
    for (const sources of [undefined, null, "page", 3, {}, { sources: [] }]) {
      expect(sourceLinks(sources)).toEqual([]);
    }
    expect(sourceLinks([null, 1, "x", {}, { type: "page" }, { type: "page", url: 5 }])).toEqual([]);
  });

  it("cuts a title to 60 characters with an ellipsis, without splitting a character", () => {
    const [long] = sourceLinks([page("https://example.com/", "a".repeat(61))]);
    expect(long!.title).toBe(`${"a".repeat(59)}…`);
    const [exact] = sourceLinks([page("https://example.com/", "a".repeat(60))]);
    expect(exact!.title).toBe("a".repeat(60));
    const [emoji] = sourceLinks([page("https://example.com/", "😀".repeat(61))]);
    expect(emoji!.title).toBe(`${"😀".repeat(59)}…`);
  });

  it("names a page without a title by its host and path", () => {
    expect(sourceLinks([page("https://example.com/prices?x=1#top", "  ")])).toEqual([
      { url: "https://example.com/prices?x=1#top", title: "example.com/prices" },
    ]);
    expect(sourceLinks([{ type: "page", url: "https://example.com/" }])[0]!.title).toBe("example.com/");
  });
});

describe("answerLinks", () => {
  it("gives the pages of an answer, and none for a blank one", () => {
    const sources = [page("https://example.com/a", "A")];
    expect(answerLinks({ content: "Yes.", sources })).toEqual([{ url: "https://example.com/a", title: "A" }]);
    for (const content of ["", " \n "]) expect(answerLinks({ content, sources })).toEqual([]);
    expect(answerLinks({ content: "Yes." })).toEqual([]);
  });
});
