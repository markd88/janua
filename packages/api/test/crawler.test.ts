import dns from "node:dns";
import { EventEmitter } from "node:events";
import http, { type RequestListener } from "node:http";
import https from "node:https";
import { Parser } from "htmlparser2";
import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { crawlerUserAgent, createCrawler, CrawlError } from "../src/clients/crawler/crawler-client.js";
import { fakeLookup, listen, PUBLIC_ADDRESS, redirectConnectionsHere } from "./public-network.js";

const TEXT = "Our shop sells sails and ropes for every boat. ".repeat(6).trim();

const servers: http.Server[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.close();
    server.closeAllConnections();
  }
});

function html(title: string, ...links: string[]): string {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return `<title>${title}</title><nav>${anchors}</nav><main><h1>${title}</h1><p>${TEXT}</p></main>`;
}

type Answer = string | { status?: number; type?: string; location?: string; body?: string } | RequestListener;

/** A website on this machine that answers with `pages`, and with 404 for every other path. */
async function startSite(pages: Record<string, Answer>) {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url!);
    const answer = pages[request.url!] ?? { status: 404 };
    if (typeof answer === "function") return answer(request, response);
    const {
      status = 200,
      type = "text/html; charset=utf-8",
      location,
      body = "",
    } = typeof answer === "string" ? { body: answer } : answer;
    response.writeHead(status, { "Content-Type": type, ...(location && { Location: location }) }).end(body);
  });
  servers.push(server);
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, port, requests };
}

interface CrawlOptions {
  maxPages?: number;
  signal?: AbortSignal;
  allowPrivateNetwork?: boolean;
  requestIntervalMs?: number;
  maxTextCharacters?: number;
}

function crawl(url: string, options: CrawlOptions = {}) {
  const progress: Array<[found: number, read: number]> = [];
  const { signal = new AbortController().signal, ...rest } = options;
  const settings = { maxPages: 50, allowPrivateNetwork: true, requestIntervalMs: 5, ...rest };
  const result = createCrawler({ ...settings, userAgent: "JanuaBot/test" }).crawl(url, {
    signal,
    onProgress: (found, read) => progress.push([found, read]),
  });
  return Object.assign(result, { progress });
}

const pathsOf = (pages: Array<{ url: string }>) => pages.map(({ url }) => new URL(url).pathname);

const urlSet = (...urls: string[]) => `<urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join("")}</urlset>`;

describe("crawler: which pages it reads", () => {
  it("follows links breadth first, on the host and under the start path, each page once", async () => {
    const site = await startSite({
      "/docs": html(
        "Docs",
        "/docs/a",
        "/docs/b?utm_source=x",
        "/docs/a#part",
        "/docs-old",
        "/",
        "http://other.example/docs/z",
      ),
      "/docs/a": html("A", "/docs/deep", "/docs"),
      "/docs/b": html("B", "deep", "mailto:a@site.example", "/docs/price.pdf", "/docs/photo.JPG"),
      "/docs/deep": html("Deep"),
    });

    const crawling = crawl(`${site.url}/docs#top`);
    const result = await crawling;

    expect(pathsOf(result.pages)).toEqual(["/docs", "/docs/a", "/docs/b", "/docs/deep"]);
    expect(result.pages[1]).toEqual({
      url: `${site.url}/docs/a`,
      title: "A",
      sections: [{ heading: "A", text: TEXT }],
    });
    expect(result).toMatchObject({ pagesFound: 4, warnings: [] });
    expect(site.requests.slice(0, 3)).toEqual(["/robots.txt", "/docs", "/sitemap.xml"]);
    expect(site.requests.slice(3).sort()).toEqual(["/docs/a", "/docs/b", "/docs/deep"]);
    expect(crawling.progress[0]).toEqual([1, 0]);
    expect(crawling.progress.at(-1)).toEqual([4, 4]);
  });

  it("reads the pages of the sitemap, and then follows no links", async () => {
    const elsewhere = await startSite({});
    const site = await startSite({
      "/": html("Home", "/linked"),
      "/listed": html("Listed", "/linked"),
      "/sitemap.xml": (request, response) =>
        response.end(
          `<sitemapindex><sitemap><loc>http://${request.headers.host}/pages.xml</loc></sitemap>` +
            `<sitemap><loc>${elsewhere.url}/other-host.xml</loc></sitemap></sitemapindex>`,
        ),
      "/pages.xml": (request, response) =>
        response.end(urlSet(`http://${request.headers.host}/listed`, `${elsewhere.url}/page`)),
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/listed"]);
    expect(site.requests).not.toContain("/linked");
    expect(elsewhere.requests).toEqual([]);
  });

  it("follows links when the sitemap lists nothing for this source", async () => {
    const site = await startSite({
      "/": html("Home", "/a"),
      "/a": html("A"),
      "/sitemap.xml": urlSet("http://other.example/x"),
    });

    expect(pathsOf((await crawl(site.url)).pages)).toEqual(["/", "/a"]);
  });

  it("reads the later sitemaps when an earlier one lists nothing to read or is not readable", async () => {
    const site = await startSite({
      "/robots.txt": "User-agent: *\nDisallow: /private/",
      "/": html("Home"),
      "/a": html("A"),
      "/sitemap.xml": (request, response) => {
        const names = ["private.xml", "packed.xml.gz", "missing.xml", "deep.xml", "good.xml"];
        const entries = names.map((name) => `<sitemap><loc>http://${request.headers.host}/${name}</loc></sitemap>`);
        response.end(`<sitemapindex>${entries.join("")}</sitemapindex>`);
      },
      "/private.xml": (request, response) => {
        const paths = ["private/1", "private/2", "price.pdf", "private/3"];
        response.end(urlSet(...paths.map((path) => `http://${request.headers.host}/${path}`)));
      },
      "/packed.xml.gz": { type: "application/gzip", body: "\u001f\u008b\b" },
      "/deep.xml": "<br>".repeat(10_000),
      "/good.xml": (request, response) => response.end(urlSet(`http://${request.headers.host}/a`)),
    });

    const result = await crawl(site.url, { maxPages: 2 });

    expect(pathsOf(result.pages)).toEqual(["/", "/a"]);
    expect(result.warnings).toEqual([
      `A sitemap could not be read: ${site.url}/packed.xml.gz`,
      `A sitemap could not be read: ${site.url}/missing.xml`,
      `A sitemap could not be read: ${site.url}/deep.xml`,
      "3 pages were skipped because the site's robots.txt does not allow reading them",
    ]);
  });

  it("follows links when the sitemap cannot be parsed, and says so", async () => {
    const site = await startSite({ "/": html("Home", "/a"), "/a": html("A"), "/sitemap.xml": "<br>".repeat(500_000) });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/a"]);
    expect(result.warnings).toEqual([`A sitemap could not be read: ${site.url}/sitemap.xml`]);
  });

  it("takes ten times the page limit from sitemaps, and says so when that hides pages", async () => {
    const elsewhere = "<url><loc>x</loc></url>".repeat(1_000);
    const site = await startSite({ "/": html("Home"), "/sitemap.xml": `<urlset>${elsewhere}</urlset>` });

    const result = await crawl(site.url, { maxPages: 3 });

    expect(pathsOf(result.pages)).toEqual(["/"]);
    expect(result.warnings).toEqual(["Only the first 30 entries of the site's sitemaps were read"]);
  });

  it("obeys robots.txt, and says how many pages that left out", async () => {
    const site = await startSite({
      "/robots.txt": { type: "text/plain", body: "User-agent: JanuaBot\nDisallow: /private\n" },
      "/": html("Home", "/private/a", "/private/b", "/private/a", "/moved", "/a"),
      "/moved": { status: 302, location: "/private/c" },
      "/private/c": html("C"),
      "/a": html("A"),
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/a"]);
    expect(site.requests).not.toContain("/private/a");
    expect(result.warnings).toEqual(["3 pages were skipped because the site's robots.txt does not allow reading them"]);
  });

  it("stops at the page limit and says so", async () => {
    const site = await startSite({
      "/": html("Home", "/a", "/b", "/c"),
      "/a": html("A"),
      "/b": html("B"),
      "/c": html("C"),
    });

    const limited = await crawl(site.url, { maxPages: 3 });
    expect(pathsOf(limited.pages)).toEqual(["/", "/a", "/b"]);
    expect(limited).toMatchObject({ pagesFound: 3, warnings: ["The page limit of 3 was reached"] });

    expect((await crawl(site.url, { maxPages: 4 })).warnings).toEqual([]);
  });

  it("stops four links away from the start page", async () => {
    const site = await startSite(
      Object.fromEntries([0, 1, 2, 3, 4, 5].map((n) => [n ? `/${n}` : "/", html(`Page ${n}`, `/${n + 1}`)])),
    );

    expect(pathsOf((await crawl(site.url)).pages)).toEqual(["/", "/1", "/2", "/3", "/4"]);
    expect(site.requests).not.toContain("/5");
  });

  it("counts a page once that several addresses lead to", async () => {
    const site = await startSite({
      "/": html("Home", "/old", "/older", "/new"),
      "/old": { status: 301, location: "/new" },
      "/older": { status: 301, location: "/" },
      "/new": html("New"),
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/new"]);
    expect(result).toMatchObject({ pagesFound: 2, warnings: [] });
  });
});

describe("crawler: pages it cannot use", () => {
  it("goes on without them and gives the reason for each", async () => {
    const site = await startSite({
      "/": html("Home", "/broken", "/short", "/data", "/huge", "/away", "/cut", "/good"),
      "/broken": { status: 500 },
      "/short": "<title>Short</title><p>Loading…</p>",
      "/data": { type: "application/json", body: "{}" },
      "/huge": { body: "x".repeat(2 * 1024 * 1024 + 1) },
      "/away": { status: 302, location: "http://localhost:1/" },
      "/cut": (_, response) => {
        response.writeHead(200, { "Content-Type": "text/html", "Content-Length": "1000" });
        response.write("x", () => response.destroy());
      },
      "/good": html("Good"),
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/good"]);
    expect(result.pagesFound).toBe(8);
    expect(result.warnings.sort()).toEqual(
      [
        `${site.url}/away was skipped: the site did not answer`,
        `${site.url}/broken was skipped: it answered with HTTP 500`,
        `${site.url}/cut was skipped: the site did not answer`,
        `${site.url}/data was skipped: it is not a web page`,
        `${site.url}/huge was skipped: it is larger than 2 MB`,
        `${site.url}/short is nearly empty: it has fewer than 200 characters of text without JavaScript`,
      ].sort(),
    );
  });

  it("is not slowed down by a very long base address and very many links", async () => {
    const links = '<a href="b">b</a>'.repeat(20_000);
    const site = await startSite({
      "/": `<base href="/${"x".repeat(900_000)}/">${html("Home", "/a")}${links}`,
      "/a": html("A"),
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/a"]);
    expect(result.warnings).toEqual([
      `Only the first 2000 links of ${site.url}/ were looked at`,
      `${site.url}/b was skipped: it answered with HTTP 404`,
    ]);
  });

  it("gives up on many links that it has to compare with many rules", async () => {
    const rules = `${`Disallow: /*${"a".repeat(480)}b\n`.repeat(999)}Disallow: /a`;
    const links = Array.from({ length: 300 }, (_, index) => `/${"a".repeat(1_900)}${index}`);
    const site = await startSite({ "/robots.txt": `User-agent: *\n${rules}`, "/": html("Home", ...links) });

    const { warnings } = await crawl(site.url);

    expect(warnings).toEqual([
      `Not all links of ${site.url}/ were looked at, because that took too long`,
      expect.stringContaining("pages were skipped because the site's robots.txt does not allow reading them"),
    ]);
  });

  it("gives up on closing tags that match none of many open elements", async () => {
    const slow = "<bb>".repeat(990) + "</bx>".repeat(400_000);
    const site = await startSite({ "/": html("Home", "/slow"), "/slow": slow, "/sitemap.xml": slow });

    const write = vi.spyOn(Parser.prototype, "write");

    const { warnings } = await crawl(site.url);

    expect(warnings).toEqual([
      `A sitemap could not be read: ${site.url}/sitemap.xml`,
      `${site.url}/slow was skipped: its content could not be read`,
    ]);
    // It gave up after the first pieces of both, which have over 60 each.
    expect(write.mock.calls.length).toBeLessThan(10);
  });

  it("is not slowed down by long host names, in links and in a sitemap", async () => {
    const name = String.fromCodePoint(...Array.from({ length: 1_900 }, (_, index) => 0x4e00 + index));
    const site = await startSite({
      "/": `<a href="http://${name}/"></a>`.repeat(340) + html("Home", "/a"),
      "/a": html("A"),
      "/sitemap.xml": urlSet(...Array<string>(340).fill(`http://${name}/`)),
    });

    const { pages, warnings } = await crawl(site.url);

    expect(pathsOf(pages)).toEqual(["/", "/a"]);
    // Reading the names would take so long that there would be a warning about it.
    expect(warnings).toEqual([]);
  });

  it("names a page that takes too long, and the start page in the error", async () => {
    const slow = "<p>a</p>".repeat(100_000);
    const site = await startSite({ "/": html("Home", "/slow"), "/slow": slow, "/start": slow });
    // As slow as a page that uses a weakness of the parser nobody knows yet.
    const write = Parser.prototype.write;
    const now = performance.now.bind(performance);
    let parsingMs = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + parsingMs);
    vi.spyOn(Parser.prototype, "write").mockImplementation(function (this: Parser, chunk: string) {
      if (!chunk.startsWith("<title>")) parsingMs += 60;
      write.call(this, chunk);
    });

    expect((await crawl(site.url)).warnings).toEqual([
      `A page took too long to read and was skipped: ${site.url}/slow`,
    ]);
    await expect(crawl(`${site.url}/start`)).rejects.toThrow(
      new CrawlError(`${site.url}/start could not be read: it took too long to read`),
    );
  });

  it("goes on after a page that does not speak HTTP, is too deep, or leads to a very long address", async () => {
    const site = await startSite({
      "/": html("Home", "/garbage", "/deep", "/long", "/host"),
      "/garbage": (request) => void request.socket.end("nonsense\r\n\r\n"),
      "/deep": "<b><!--</b>-->".repeat(140_000),
      "/long": { status: 302, location: `/${"x".repeat(5_000)}` },
      [`/${"x".repeat(5_000)}`]: html("Long"),
      "/host": { status: 302, location: `http://${"x".repeat(300)}.example/` },
    });

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/"]);
    expect(result.warnings.sort()).toEqual([
      `${site.url}/deep was skipped: its content could not be read`,
      `${site.url}/garbage was skipped: it did not answer with valid HTTP`,
      `${site.url}/host was skipped: it leads to an address that is not valid`,
      `${site.url}/long was skipped: it leads to an address that is too long`,
    ]);
  });

  it("goes on after an error that nobody thought of, and logs its type and code but not its message", async () => {
    const site = await startSite({
      "/": html("Home", "/moved", "/a"),
      "/moved": { status: 302, location: "https://127.0.0.1:1/" },
      "/a": html("A"),
    });
    // Node's code for a certificate with a key that is too short, among others.
    const error = Object.assign(new Error("secret"), { code: "UNSPECIFIED" });
    vi.spyOn(https, "get").mockImplementation(() => {
      const request = new EventEmitter();
      setImmediate(() => request.emit("error", error));
      return request as http.ClientRequest;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await crawl(site.url);

    expect(pathsOf(result.pages)).toEqual(["/", "/a"]);
    expect(result.warnings).toEqual([`${site.url}/moved was skipped: it could not be read`]);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({ event: "crawler.read_failed", errorType: "Error", code: "UNSPECIFIED" });
    expect(line).not.toContain("secret");
  });

  it("rejects with a readable error when the start page fails in a way that nobody thought of", async () => {
    const site = await startSite({ "/": html("Home") });
    vi.spyOn(http, "get").mockImplementation(() => {
      throw Object.assign(new TypeError("secret"), { code: "EAFNOSUPPORT" });
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(crawl(site.url)).rejects.toThrow(new CrawlError(`${site.url}/ could not be read`));
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("skips a page that leads outside the source", async () => {
    const site = await startSite({
      "/docs": html("Docs", "/docs/moved"),
      "/docs/moved": { status: 302, location: "/login" },
      "/login": html("Sign in"),
    });

    const result = await crawl(`${site.url}/docs`);

    expect(pathsOf(result.pages)).toEqual(["/docs"]);
    expect(result.warnings).toEqual([`${site.url}/docs/moved was skipped: it leads outside this source`]);
  });

  it("gives up on a page after 10 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let isAsked = () => {};
    const asked = new Promise<void>((resolve) => (isAsked = resolve));
    const site = await startSite({ "/": html("Home", "/slow"), "/slow": () => isAsked() });

    const crawling = crawl(site.url);
    await asked;
    vi.advanceTimersByTime(10_000);

    expect((await crawling).warnings).toEqual([
      `${site.url}/slow was skipped: it took longer than 10 seconds to answer`,
    ]);
  });
});

describe("crawler: a start page it cannot read", () => {
  it.each<[string, Record<string, Answer>, string]>([
    ["answers with an error", { "/": { status: 503 } }, "it answered with HTTP 503"],
    ["is nested too deeply", { "/": "<b>".repeat(2_000) }, "its content could not be read"],
    ["is not HTML", { "/": { type: "application/pdf" } }, "it is not a web page"],
    [
      "is not allowed",
      { "/robots.txt": "User-agent: *\nDisallow: /", "/": html("Home") },
      "the site's robots.txt does not allow it",
    ],
    [
      "has a robots.txt that fails",
      { "/robots.txt": { status: 500 }, "/": html("Home") },
      "the site's robots.txt answered with HTTP 500",
    ],
  ])("rejects when it %s", async (_, pages, reason) => {
    const site = await startSite(pages);
    const error = await crawl(site.url).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CrawlError);
    expect((error as Error).message).toBe(`${site.url}/ could not be read: ${reason}`);
  });

  it("rejects when the site does not answer", async () => {
    const site = await startSite({});
    servers.pop()!.close();

    await expect(crawl(site.url)).rejects.toThrow(`${site.url}/ could not be read: the site did not answer`);
  });

  it("rejects an address that is not one", async () => {
    await expect(crawl("site.example")).rejects.toThrow(CrawlError);
  });
});

describe("crawler: names and private addresses", () => {
  function resolveNames(hosts: Record<string, string>) {
    const names = Object.entries(hosts).map(([name, address]) => [name, [[address]]]);
    vi.spyOn(dns, "lookup").mockImplementation(fakeLookup(Object.fromEntries(names)).lookup);
    return redirectConnectionsHere();
  }

  it("refuses a private address, and says which setting allows it", async () => {
    const connections = resolveNames({ "inside.example": "10.0.0.5" });

    await expect(crawl("http://inside.example/", { allowPrivateNetwork: false })).rejects.toThrow(
      "it is on a private network (JANUA_CRAWL_ALLOW_PRIVATE_NETWORK allows that)",
    );
    expect(connections).toEqual([]);
  });

  it("does not follow a page or a sitemap to a private address", async () => {
    const connections = resolveNames({ "site.example": PUBLIC_ADDRESS, "inside.example": "10.0.0.5" });
    const site = await startSite({
      "/": html("Home", "/inside"),
      "/sitemap.xml": { status: 302, location: "http://inside.example/sitemap.xml" },
      "/inside": { status: 302, location: "http://inside.example/secret" },
    });

    const result = await crawl(`http://site.example:${site.port}/`, { allowPrivateNetwork: false });

    expect(result.pages).toHaveLength(1);
    expect(result.warnings).toEqual([
      `A sitemap could not be read: http://site.example:${site.port}/sitemap.xml`,
      expect.stringContaining("/inside was skipped: it is on a private network"),
    ]);
    expect(new Set(connections.flat())).toEqual(new Set([PUBLIC_ADDRESS]));
  });

  it("goes on at the www address that the start page leads to", async () => {
    resolveNames({ "site.example": PUBLIC_ADDRESS, "www.site.example": PUBLIC_ADDRESS });
    const site = await startSite({
      "/": (request, response) =>
        request.headers.host!.startsWith("www.")
          ? response.setHeader("Content-Type", "text/html").end(html("Home", "/a"))
          : response.writeHead(301, { Location: `http://www.${request.headers.host}/` }).end(),
      "/a": html("A"),
    });

    const { pages } = await crawl(`http://site.example:${site.port}/`, { allowPrivateNetwork: false });

    expect(pages.map(({ url }) => url)).toEqual([
      `http://www.site.example:${site.port}/`,
      `http://www.site.example:${site.port}/a`,
    ]);
  });

  it("names the address to add when the start page leads to another site", async () => {
    resolveNames({ "old.example": PUBLIC_ADDRESS, "new.example": PUBLIC_ADDRESS });
    const site = await startSite({
      "/": (request, response) =>
        request.headers.host!.startsWith("new.")
          ? response.setHeader("Content-Type", "text/html").end(html("New"))
          : response.writeHead(301, { Location: `http://new.example:${site.port}/` }).end(),
    });

    await expect(crawl(`http://old.example:${site.port}/`, { allowPrivateNetwork: false })).rejects.toThrow(
      `it leads to http://new.example:${site.port}/. Add that address instead`,
    );
  });
});

describe("crawler: manners and limits", () => {
  it("sends its name, at most 2 requests at a time, and 250 ms apart", async () => {
    const starts: number[] = [];
    const agents = new Set<unknown>();
    let open = 0;
    let mostOpen = 0;
    const names = ["/a", "/b", "/c", "/d", "/e"];
    const slowly =
      (body: string): RequestListener =>
      (request, response) => {
        starts.push(performance.now());
        agents.add(request.headers["user-agent"]);
        open += 1;
        mostOpen = Math.max(mostOpen, open);
        setTimeout(() => {
          open -= 1;
          response.setHeader("Content-Type", "text/html").end(body);
        }, 600);
      };
    const site = await startSite({
      "/": html("Home", ...names),
      ...Object.fromEntries(names.map((name) => [name, slowly(html(name))])),
    });

    expect((await crawl(site.url, { requestIntervalMs: undefined })).pages).toHaveLength(6);
    expect(mostOpen).toBe(2);
    expect(agents).toEqual(new Set(["JanuaBot/test"]));
    // A little less than 250 ms, because the requests do not all take equally long to arrive.
    for (const [index, start] of starts.slice(1).entries()) expect(start - starts[index]!).toBeGreaterThan(200);
  });

  it("stops when it is told to, with the reason", async () => {
    const controller = new AbortController();
    const reason = new Error("deleted");
    const site = await startSite({
      "/": html("Home", "/a", "/b", "/c"),
      "/a": () => controller.abort(reason),
    });

    await expect(crawl(site.url, { signal: controller.signal })).rejects.toBe(reason);
    const count = site.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(site.requests).toHaveLength(count);
  });

  it("returns what it has after 5 minutes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const slowly = (body: string) => (_: unknown, response: http.ServerResponse) => {
      vi.advanceTimersByTime(1_500);
      response.setHeader("Content-Type", "text/html").end(body);
    };
    const names = Array.from({ length: 400 }, (_, index) => `/${index}`);
    const site = await startSite({
      "/": slowly(html("Home", ...names)),
      ...Object.fromEntries(names.map((name) => [name, slowly(html(name))])),
    });

    const { pages, warnings } = await crawl(site.url, { maxPages: 500, requestIntervalMs: 0 });

    expect(warnings).toEqual(["The time limit of 5 minutes was reached"]);
    expect(pages.length).toBeGreaterThan(150);
    expect(pages.length).toBeLessThan(250);
  });

  it("reads no more pages once it has as much text as it keeps, and says so once", async () => {
    const site = await startSite({
      "/": html("Home", "/a", "/b", "/c", "/d"),
      ...Object.fromEntries(["/a", "/b", "/c", "/d"].map((path) => [path, html(path)])),
    });

    // Enough for one page, not for two.
    const { pages, warnings } = await crawl(site.url, { maxTextCharacters: 500 });

    expect(pathsOf(pages)).toEqual(["/"]);
    expect(warnings).toEqual(["The website has more text than Janua reads, so the rest was left out"]);
    expect(site.requests).not.toContain("/c");
    expect(site.requests).not.toContain("/d");
  });

  it("keeps the first sections of a page that has too many, also when they are nearly empty", async () => {
    const site = await startSite({ "/": "<main>" + "<h2>a</h2><p>b</p>".repeat(1_000) + "</main>" });

    const { pages, warnings } = await crawl(site.url, { maxTextCharacters: 5_000 });

    expect(pages).toHaveLength(1);
    expect(pages[0]!.sections[0]).toEqual({ heading: "a", text: "b" });
    expect(pages[0]!.sections.length).toBeLessThanOrEqual(50);
    expect(warnings).toEqual(["The website has more text than Janua reads, so the rest was left out"]);
  });

  it("gives its version and the project's address in its name", () => {
    expect(crawlerUserAgent()).toBe(`JanuaBot/${packageJson.version} (+https://github.com/markd88/janua)`);
  });
});
