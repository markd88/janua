import { describe, expect, it } from "vitest";
import { isAtOrUnder, normalizeUrl } from "../src/clients/crawler/normalize-url.js";

describe("normalizeUrl", () => {
  it.each([
    ["https://Site.example/a#part", "https://site.example/a"],
    ["https://site.example/?utm_source=x&UTM_Campaign=y&gclid=1&fbclid=2", "https://site.example/"],
    ["https://site.example/a?page=2&utm_source=x&q=a%20b&flag", "https://site.example/a?page=2&q=a%20b&flag"],
    ["https://site.example/a?", "https://site.example/a"],
    ["https://site.example:443/a/../b", "https://site.example/b"],
    ["http://site.example:8080/", "http://site.example:8080/"],
  ])("turns %s into %s", (url, expected) => {
    expect(normalizeUrl(url)?.href).toBe(expected);
  });

  it("resolves a relative address", () => {
    expect(normalizeUrl("../b", "https://site.example/a/c")?.href).toBe("https://site.example/b");
  });

  it.each([
    "mailto:a@site.example",
    "javascript:void(0)",
    "https://user:pass@site.example/",
    "https://",
    "site.example",
  ])("gives nothing for %s", (url) => {
    expect(normalizeUrl(url)).toBeUndefined();
  });
});

describe("isAtOrUnder", () => {
  it.each([
    ["https://site.example/docs", true],
    ["https://site.example/docs/", true],
    ["http://site.example/docs/a?b=1", true],
    ["https://site.example/docs-old", false],
    ["https://site.example/", false],
    ["https://blog.site.example/docs/a", false],
    ["https://site.example:8443/docs/a", false],
  ])("%s under /docs: %s", (url, expected) => {
    expect(isAtOrUnder(new URL(url), { host: "site.example", path: "/docs" })).toBe(expected);
    expect(isAtOrUnder(new URL(url), { host: "site.example", path: "/docs/" })).toBe(expected);
  });

  it("puts every path under /", () => {
    expect(isAtOrUnder(new URL("https://site.example/a"), { host: "site.example", path: "/" })).toBe(true);
  });
});
