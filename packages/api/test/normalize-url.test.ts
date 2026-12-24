import { describe, expect, it, vi } from "vitest";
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

describe("normalizeUrl with long addresses", () => {
  const start = "https://site.example/";

  it("ignores an address of more than 2,000 characters", () => {
    expect(normalizeUrl(start + "a".repeat(2_000 - start.length))).toBeDefined();
    expect(normalizeUrl(start + "a".repeat(2_001 - start.length))).toBeUndefined();
    expect(normalizeUrl("b", start + "a".repeat(2_000))).toBeUndefined();
    // Longer only after it is encoded.
    expect(normalizeUrl(start + "é".repeat(1_000))).toBeUndefined();
  });
});

describe("normalizeUrl with long host names", () => {
  // Different characters, because the conversion to ASCII takes longest for those.
  const longName = String.fromCodePoint(...Array.from({ length: 254 }, (_, index) => 0x4e00 + index));

  it.each([
    "http://HOST/",
    "HTTP:HOST",
    "http:/\\HOST:8080/a",
    " \t//HOST/",
    "h\nttp://HOST/",
    "/\t/HOST/",
    "//user@HOST",
    "http://user@HOST",
  ])("does not give %j to the URL parser", (pattern) => {
    const parse = vi.spyOn(URL, "canParse");
    expect(normalizeUrl(pattern.replace("HOST", longName), "https://site.example/")).toBeUndefined();
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it("accepts a host of 253 characters, and a long path", () => {
    expect(normalizeUrl(`https://${"a.".repeat(126)}a:8080/`)).toBeDefined();
    expect(normalizeUrl(`/${"a".repeat(1_000)}`, "https://site.example/")).toBeDefined();
    expect(normalizeUrl(`https://site.example/@${"a".repeat(1_000)}`)).toBeDefined();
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
