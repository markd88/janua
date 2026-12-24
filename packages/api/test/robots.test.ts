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

  it("compares letters outside ASCII in their encoded form", () => {
    expect(allows("User-agent: *\nDisallow: /café", "/café/a")).toBe(false);
    expect(allows("User-agent: *\nDisallow: /caf%c3%a9", "/café/a")).toBe(false);
  });
});
