import { describe, expect, it } from "vitest";
import { htmlToText } from "../src/clients/crawler/html-to-text.js";
import { MarkupError } from "../src/clients/crawler/markup-util.js";

const read = (html: string) => htmlToText(html);
const textOf = (html: string) =>
  read(html)
    .sections.map((section) => section.text)
    .join("|");

describe("htmlToText", () => {
  it("cuts a page into sections at its headings", () => {
    const page = read(`<!doctype html><html><head><title> Our
      prices </title></head><body>
      <p>Before</p><h1>Prices</h1><p>Haircut&nbsp;&amp; wash: &euro;40</p><h2>For <em>kids</em></h2><p>One.</p><p>Two.</p>
      <h5>Small print</h5></body></html>`);
    expect(page.title).toBe("Our prices");
    expect(page.sections).toEqual([
      { heading: "", text: "Before" },
      { heading: "Prices", text: "Haircut & wash: €40" },
      { heading: "For kids", text: "One.\n\nTwo.\n\nSmall print" },
    ]);
  });

  it.each([
    "<script>x()</script>",
    "<style>p{}</style>",
    "<noscript>x</noscript>",
    "<template>x</template>",
    "<nav>x</nav>",
    "<header>x</header>",
    "<footer>x</footer>",
    "<aside>x</aside>",
    "<form>x</form>",
    "<div hidden>x</div>",
    '<div aria-hidden="true">x</div>',
    "<svg><title>x</title><text>x</text></svg>",
    "<!-- x -->",
  ])("drops %s", (html) => {
    expect(textOf(`<body>${html}<p>Kept</p><p aria-hidden="false">too</p></body>`)).toBe("Kept\n\ntoo");
  });

  it("keeps only main, or else the articles", () => {
    expect(textOf("<body><p>a</p><article>b</article><main><p>c</p></main></body>")).toBe("c");
    expect(textOf("<p>a</p><article>b<article>c</article></article><article>d</article>")).toBe("b\n\nc\n\nd");
  });

  it("keeps words, lines and paragraphs apart", () => {
    expect(textOf("<table><tr><td>Haircut</td><td>$40</td></tr><tr><td>Wash</td><td>$10</td></tr></table>")).toBe(
      "Haircut $40\nWash $10",
    );
    expect(textOf("<ul><li>One</li><li>T<b>w</b>o</li></ul>a<br>b\n\n\nc")).toBe("One\nTwo\n\na\nb c");
  });

  it("takes the title from the first h1 without a title", () => {
    expect(read("<title> </title><header><h1>Welcome <b>in</b></h1></header><h1>Second</h1>").title).toBe("Welcome in");
    expect(read("<p>x</p>").title).toBe("");
    expect(read("<svg><title>Logo</title></svg><h1>Shop</h1>").title).toBe("Shop");
  });

  it("returns the links of the whole page, also in its menu", () => {
    const { links } = read('<nav><a href="/a">A</a></nav><main><a href="b?x=1&amp;y=2">B</a><a name="c">C</a></main>');
    expect(links).toEqual(["/a", "b?x=1&y=2"]);
    expect(read('<base href="/docs/"><a href="a">A</a>').baseHref).toBe("/docs/");
  });

  it("takes the text of nested headings for the title once", () => {
    expect(read("<h1> </h1><h1>Our <h1>shop</h1></h1><h1>Other</h1>").title).toBe("Our shop");
  });

  // Each is about 2 MB, the most that is read of a page.
  it.each([
    ["many paragraphs", "<div><p>hello <a href=x>x</a></p></div>".repeat(50_000)],
    ["many unclosed paragraphs and items", "<ul><li>a<li>b<p>c<p>d</ul>".repeat(75_000)],
    ["empty headings inside each other", "<h1>".repeat(900) + "<br>".repeat(490_000)],
    ["many headings", "<h1>a</h1>".repeat(200_000)],
    ["closing tags without an opening one", "<b>".repeat(900) + "</x>".repeat(500_000)],
  ])("is quick with %s", (_, html) => {
    const startedAt = performance.now();
    read(html);
    expect(performance.now() - startedAt).toBeLessThan(1_500);
  });

  it.each([
    ["open elements", "<div>".repeat(400_000)],
    ["4,900 headings", "<h1>".repeat(4_900)],
    ["closing tags in comments", "<b><!--</b>-->".repeat(140_000)],
    ["closing tags in attributes", '<b a="</b>">'.repeat(160_000)],
    ["closing tags of other elements", "<div></x>".repeat(200_000)],
    ["closing tags in scripts", "<b><script></b></script>".repeat(80_000)],
    // The parser keeps a list of these that closing the element around them does not shorten.
    ["elements that switch between SVG and HTML", "<b><desc></b>".repeat(150_000)],
  ])("refuses a page nested very deeply at once: %s", (_, html) => {
    const startedAt = performance.now();
    expect(() => read(html)).toThrow(MarkupError);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
