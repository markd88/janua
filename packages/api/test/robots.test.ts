import { describe, expect, it } from "vitest";
import { parseRobots } from "../src/clients/crawler/robots.js";

function allows(text: string, path: string): boolean {
  return parseRobots(text, "JanuaBot")(new URL(path, "https://site.example"));
}

describe("parseRobots", () => {
  it("allows everything without a rule", () => {
    expect(allows("", "/a")).toBe(true);
    expect(allows("<html>Not found</html>", "/a")).toBe(true);
    expect(allows("User-agent: *\nDisallow:", "/a")).toBe(true);
  });

  it("follows the rules for every robot", () => {
    const text = "User-agent: *\nDisallow: /private # not public\n";
    expect(allows(text, "/private/a")).toBe(false);
    expect(allows(text, "/public")).toBe(true);
  });

  it("follows only the rules for JanuaBot when there are any", () => {
    const text = "User-agent: *\nDisallow: /\n\nUser-agent: OtherBot\nUser-agent: januabot\nDisallow: /cart";
    expect(allows(text, "/a")).toBe(true);
    expect(allows(text, "/cart")).toBe(false);
  });

  it("ignores the rules for other robots", () => {
    expect(allows("User-agent: OtherBot\nDisallow: /", "/a")).toBe(true);
  });

  it("joins the groups of one robot", () => {
    const text =
      "User-agent: JanuaBot\nDisallow: /a\n\nUser-agent: *\nDisallow: /b\n\nUser-agent: JanuaBot\nDisallow: /c";
    expect(["/a", "/b", "/c"].map((path) => allows(text, path))).toEqual([false, true, false]);
  });

  it("lets the longest match win, and allow win a tie", () => {
    const text = "User-agent: *\nDisallow: /shop\nAllow: /shop/open\nDisallow: /tie\nAllow: /tie";
    expect(allows(text, "/shop/other")).toBe(false);
    expect(allows(text, "/shop/open/a")).toBe(true);
    expect(allows(text, "/tie")).toBe(true);
  });

  it("knows wildcards, the end sign and the query", () => {
    const text = "User-agent: *\nDisallow: /*.php$\nDisallow: /*?sort=\nDisallow: /x*y*z$";
    expect(allows(text, "/a/b.php")).toBe(false);
    expect(allows(text, "/a/b.php5")).toBe(true);
    expect(allows(text, "/list?sort=up")).toBe(false);
    expect(allows(text, "/x1y2z3z")).toBe(false);
    expect(allows(text, "/xz")).toBe(true);
  });

  it("counts repeated wildcards as one", () => {
    const text = "User-agent: *\nDisallow: /a****b\nAllow: /a*b";
    expect(allows(text, "/axb")).toBe(true);
    expect(allows("User-agent: *\nDisallow: /****$", "/a")).toBe(false);
  });

  it("finds a part that starts again inside itself", () => {
    expect(allows("User-agent: *\nDisallow: /*aab", "/aaab")).toBe(false);
    expect(allows("User-agent: *\nDisallow: /*abac*x", "/ababacx")).toBe(false);
    expect(allows("User-agent: *\nDisallow: /*abac*x", "/ababax")).toBe(true);
  });

  it("reads the first 1,000 rules and the first 500 KiB, without a rule that is cut off", () => {
    const rules = Array.from({ length: 1_001 }, (_, index) => `Disallow: /${index}/`).join("\n");
    expect(allows(`User-agent: *\n${rules}`, "/999/")).toBe(false);
    expect(allows(`User-agent: *\n${rules}`, "/1000/")).toBe(true);

    const start = "User-agent: *\nDisallow: /a\n";
    const cutOff = "\nDisallow: /";
    const filler = "#".repeat(500 * 1024 - start.length - cutOff.length);
    expect(allows(`${start}${filler}${cutOff}private\n`, "/a")).toBe(false);
    expect(allows(`${start}${filler}${cutOff}private\n`, "/b")).toBe(true);
  });

  it.each([
    ["one rule of wildcards", `Disallow: /${"*".repeat(2_000_000)}`, "/b"],
    ["one rule of many parts", `Disallow: /${"*a".repeat(240_000)}*b`, `/${"a".repeat(1_900)}`],
    ["many rules that almost match", `Disallow: /*${"a".repeat(480)}b\n`.repeat(1_000), `/${"a".repeat(1_900)}`],
    ["many names", `${"User-agent: x\n".repeat(17_000)}${"Allow: /a\n".repeat(17_000)}`, "/b"],
  ])("is quick with %s", (_, rules, path) => {
    const startedAt = performance.now();
    const isAllowed = parseRobots(`User-agent: *\n${rules}`, "JanuaBot");
    for (let count = 0; count < 20; count += 1) isAllowed(new URL(path, "https://site.example"));
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  it("compares letters outside ASCII in their encoded form", () => {
    expect(allows("User-agent: *\nDisallow: /café", "/café/a")).toBe(false);
    expect(allows("User-agent: *\nDisallow: /caf%c3%a9", "/café/a")).toBe(false);
  });
});
