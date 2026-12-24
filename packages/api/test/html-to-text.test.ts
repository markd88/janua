import { Parser } from "htmlparser2";
import { afterEach, describe, expect, it, vi } from "vitest";
import { htmlToText } from "../src/clients/crawler/html-to-text.js";
import { MarkupTimeoutError } from "../src/clients/crawler/markup-util.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const read = (html: string) => htmlToText(html, new AbortController().signal);

async function textOf(html: string): Promise<string> {
  const { sections } = await read(html);
  return sections.map((section) => section.text).join("|");
}

/** Over 20 times what each page takes on a developer's computer, so that a busy or slow one passes too. */
const LIMIT_MS = 3_000;

describe("htmlToText", () => {
  it("cuts a page into sections at its headings", async () => {
    const page = await read(`<!doctype html><html><head><title> Our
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
  ])("drops %s", async (html) => {
    expect(await textOf(`<body>${html}<p>Kept</p><p aria-hidden="false">too</p></body>`)).toBe("Kept\n\ntoo");
  });

  it("keeps only main, or else the articles", async () => {
    expect(await textOf("<body><p>a</p><article>b</article><main><p>c</p></main></body>")).toBe("c");
    expect(await textOf("<p>a</p><article>b<article>c</article></article><article>d</article>")).toBe("b\n\nc\n\nd");
  });

  it("keeps words, lines and paragraphs apart", async () => {
    expect(await textOf("<table><tr><td>Haircut</td><td>$40</td></tr><tr><td>Wash</td><td>$10</td></tr></table>")).toBe(
      "Haircut $40\nWash $10",
    );
    expect(await textOf("<ul><li>One</li><li>T<b>w</b>o</li></ul>a<br>b\n\n\nc")).toBe("One\nTwo\n\na\nb c");
  });

  it("takes the title from the first h1 without a title", async () => {
    expect((await read("<title> </title><header><h1>Welcome <b>in</b></h1></header><h1>Second</h1>")).title).toBe(
      "Welcome in",
    );
    expect((await read("<p>x</p>")).title).toBe("");
    expect((await read("<svg><title>Logo</title></svg><h1>Shop</h1>")).title).toBe("Shop");
  });

  it("returns the links of the whole page, also in its menu", async () => {
    const { links } = await read(
      '<nav><a href="/a">A</a></nav><main><a href="b?x=1&amp;y=2">B</a><a name="c">C</a></main>',
    );
    expect(links).toEqual(["/a", "b?x=1&y=2"]);
    expect((await read('<base href="/docs/"><a href="a">A</a>')).baseHref).toBe("/docs/");
  });

  it("takes the text of nested headings for the title once", async () => {
    expect((await read("<h1> </h1><h1>Our <h1>shop</h1></h1><h1>Other</h1>")).title).toBe("Our shop");
  });

  // Each is about 700 KB of very short elements, so that the time limit of the parser is far away on a slow computer.
  it.each([
    ["many paragraphs", "<div><p>hello <a href=x>x</a></p></div>".repeat(17_000)],
    ["many unclosed paragraphs and items", "<ul><li>a<li>b<p>c<p>d</ul>".repeat(25_000)],
    ["empty headings inside each other", "<h1>".repeat(900) + "<br>".repeat(170_000)],
    ["many headings", "<h1>a</h1>".repeat(70_000)],
    ["1,000 closing tags without an opening one", "<bb>".repeat(990) + "</bx>".repeat(1_000)],
  ])(
    "is quick with %s",
    async (_, html) => {
      const startedAt = performance.now();
      await read(html);
      // Far more than it takes, and far less than with a step that looks again at what is inside each element.
      expect(performance.now() - startedAt).toBeLessThan(LIMIT_MS);
    },
    60_000,
  );

  it.each([
    ["open elements", "<div>".repeat(400_000)],
    ["4,900 headings", "<h1>".repeat(4_900)],
    ["closing tags in comments", "<b><!--</b>-->".repeat(140_000)],
    ["closing tags in attributes", '<b a="</b>">'.repeat(160_000)],
    ["closing tags of other elements", "<div></x>".repeat(200_000)],
    ["closing tags in scripts", "<b><script></b></script>".repeat(80_000)],
    // The parser compares each of these with the names of all open elements, slowest for names of the same length.
    ["closing tags without an opening one", "<bb>".repeat(990) + "</bx>".repeat(400_000)],
    ["closing tags of void elements", "<bb>".repeat(990) + "</br></img>".repeat(180_000)],
    // The parser keeps a list of these that closing the element around them does not shorten.
    ["elements that switch between SVG and HTML", "<b><desc></b>".repeat(150_000)],
  ])("refuses a page made to be slow at once: %s", async (_, html) => {
    const write = vi.spyOn(Parser.prototype, "write");
    // Not a MarkupTimeoutError, which is for what no other limit stops.
    await expect(read(html)).rejects.toMatchObject({ name: "MarkupError" });
    // After the first pieces of 32 KB, of 20 to 120.
    expect(write.mock.calls.length).toBeLessThan(10);
  });

  it("reads an ordinary page of 2 MB completely", async () => {
    const sentence = 'We sell sails, ropes &amp; anchors, and <a href="/contact">help you</a> to choose. ';
    const paragraph = `<p class="text">${sentence.repeat(5)}</p>\n`;
    const count = Math.floor((2 * 1024 * 1024) / paragraph.length);

    const page = await read(`<title>Shop</title><main>${paragraph.repeat(count)}<p>The end.</p></main>`);

    expect(page.links).toHaveLength(count * 5);
    expect(page.sections[0]?.text.split("\n\n")).toHaveLength(count + 1);
    expect(page.sections[0]?.text.endsWith("The end.")).toBe(true);
  });

  it("gives up on a page that takes too long, whatever the reason", async () => {
    let now = 0;
    // A clock on which every look takes 30 ms, as if the parser was slow.
    vi.spyOn(performance, "now").mockImplementation(() => (now += 30));

    await expect(read("<p>a</p>".repeat(100_000))).rejects.toThrow(MarkupTimeoutError);
  });

  it("keeps a page that was parsed to its end, however long that took", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 5_000));

    expect(await textOf("<p>All of it</p>")).toBe("All of it");
  });

  it("stops with the reason of the signal", async () => {
    const controller = new AbortController();
    const reason = new Error("deleted");
    const reading = htmlToText("<h1>a</h1>".repeat(1_000), controller.signal);
    controller.abort(reason);
    await expect(reading).rejects.toBe(reason);
  });
});

describe("titles and headings of any length", () => {
  it("are cut to 200 characters", async () => {
    const page = await read(
      `<title>${"title ".repeat(80_000)}</title><h2>${"heading ".repeat(40_000)}</h2><p>Text</p>`,
    );

    expect(page.title).toMatch(/^(title )+title…$/);
    expect(page.title.length).toBeLessThanOrEqual(200);
    expect(page.sections).toEqual([{ heading: expect.stringMatching(/^(heading )+heading…$/), text: "Text" }]);
    expect(page.sections[0]!.heading.length).toBeLessThanOrEqual(200);
  });

  it("are cut from the first h1 too, when that is the title", async () => {
    expect((await read(`<h1>${"x".repeat(300_000)}</h1>`)).title).toBe(`${"x".repeat(199)}…`);
  });
});
