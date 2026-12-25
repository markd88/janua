import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Parser } from "htmlparser2";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CrawlError, createCrawler } from "../src/clients/crawler/crawler-client.js";
import { createThreadedCrawler } from "../src/clients/crawler/threaded-crawler.js";
import { listen, PUBLIC_ADDRESS } from "./public-network.js";

const OPTIONS = { maxPages: 5, allowPrivateNetwork: true, userAgent: "JanuaBot/test", requestIntervalMs: 1 };
const TEXT = "Our shop sells sails and ropes for every boat. ".repeat(6).trim();
const servers: http.Server[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.close();
    server.closeAllConnections();
  }
});

/** A website on this machine. A path that is not in `pages` gets a 404, and one that is undefined no answer. */
async function startSite(pages: Record<string, string | undefined>) {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    const path = request.url!;
    requests.push(path);
    if (path in pages && pages[path] === undefined) return;
    response.writeHead(path in pages ? 200 : 404, { "Content-Type": "text/html" }).end(pages[path]);
  });
  servers.push(server);
  /** How many connections the crawler has open. A thread that has ended has none. */
  const openConnections = () =>
    new Promise<number>((resolve, reject) =>
      server.getConnections((error, count) => (error ? reject(error) : resolve(count))),
    );
  return { url: `http://127.0.0.1:${await listen(server)}`, requests, openConnections };
}

const page = (title: string, ...links: string[]) =>
  `<title>${title}</title><main><h1>${title}</h1><p>${TEXT}</p></main>${links.map((link) => `<a href="${link}">x</a>`).join("")}`;

/** A thread that runs this code instead of the crawler. */
const threadWith = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`);

const hooks = (signal = new AbortController().signal) => ({ signal, onProgress: vi.fn() });

describe("threaded crawler", () => {
  it("gives what the crawler gives, without parsing anything on this thread", async () => {
    const site = await startSite({ "/": page("Home", "/a", "/missing"), "/a": page("A") });
    const expected = await createCrawler(OPTIONS).crawl(site.url, hooks());
    const parse = vi.spyOn(Parser.prototype, "write");
    const own = hooks();

    const result = await createThreadedCrawler(OPTIONS).crawl(site.url, own);

    expect(result).toEqual(expected);
    expect(result.pages.map(({ title }) => title)).toEqual(["Home", "A"]);
    expect(result.warnings).toEqual([`${site.url}/missing was skipped: it answered with HTTP 404`]);
    expect(own.onProgress).toHaveBeenLastCalledWith(3, 3);
    expect(parse).not.toHaveBeenCalled();
  });

  it("rejects with the crawler's message for the merchant", async () => {
    const site = await startSite({});

    await expect(createThreadedCrawler(OPTIONS).crawl(site.url, hooks())).rejects.toThrow(
      new CrawlError(`${site.url}/ could not be read: it answered with HTTP 404`),
    );
  });

  it("ends the thread when it is told to, with the reason", async () => {
    const site = await startSite({ "/": page("Home", "/a", "/b"), "/a": undefined, "/b": undefined });
    const controller = new AbortController();
    const reason = new Error("deleted");
    const own = hooks(controller.signal);
    const crawling = createThreadedCrawler(OPTIONS).crawl(site.url, own);
    await vi.waitFor(() => expect(site.requests).toContain("/a"));
    expect(await site.openConnections()).toBeGreaterThan(0);

    controller.abort(reason);

    await expect(crawling).rejects.toBe(reason);
    const { length } = site.requests;
    const calls = own.onProgress.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(site.requests).toHaveLength(length);
    expect(own.onProgress).toHaveBeenCalledTimes(calls);
    await vi.waitFor(async () => expect(await site.openConnections()).toBe(0));
  });

  it("starts no thread when it is too late", async () => {
    const site = await startSite({ "/": page("Home") });
    const reason = new Error("stopped");

    await expect(createThreadedCrawler(OPTIONS).crawl(site.url, hooks(AbortSignal.abort(reason)))).rejects.toBe(reason);
    expect(site.requests).toEqual([]);
  });

  it("gives up on a thread that does not answer", async () => {
    const crawler = createThreadedCrawler(OPTIONS, { entry: threadWith("while (true) {}"), timeLimitMs: 200 });

    // This thread is free meanwhile: otherwise its own timer could not end the other one.
    await expect(crawler.crawl("https://spa.example/", hooks())).rejects.toThrow(
      new CrawlError("The website took too long to read, so Janua stopped"),
    );
  });

  it("says that a website is too large when the thread runs out of memory", async () => {
    const entry = threadWith("throw Object.assign(new Error('Out'), { code: 'ERR_WORKER_OUT_OF_MEMORY' })");

    await expect(createThreadedCrawler(OPTIONS, { entry }).crawl("https://spa.example/", hooks())).rejects.toThrow(
      new CrawlError("The website is too large to read"),
    );
  });

  it.each([
    ["throws", "throw new TypeError('secret')", "TypeError"],
    ["ends without a result", "process.exit(0)", "Error"],
  ])("rejects with an error that is not for the merchant when the thread %s", async (_name, code, name) => {
    const crawling = createThreadedCrawler(OPTIONS, { entry: threadWith(code) }).crawl("https://spa.example/", hooks());

    const error: unknown = await crawling.catch((reason: unknown) => reason);

    expect(error).toMatchObject({ name });
    expect(error).not.toBeInstanceOf(CrawlError);
  });

  it("rejects at once when it is told to stop, also while the thread answers nothing and cannot end by itself", async () => {
    const controller = new AbortController();
    const reason = new Error("deleted");
    const code = `import { parentPort } from "node:worker_threads";
      parentPort.postMessage({ type: "progress", found: 1, read: 0 });
      while (true) {}`;
    const own = hooks(controller.signal);
    const crawling = createThreadedCrawler(OPTIONS, { entry: threadWith(code) }).crawl("https://spa.example/", own);
    await vi.waitFor(() => expect(own.onProgress).toHaveBeenCalled());
    let turns = 0;
    const settled = crawling.catch((error: unknown) => ({ error, turns }));

    controller.abort(reason);
    // The end of a thread takes at least one turn of the event loop, so this shows that nothing waited for it.
    setImmediate(() => (turns += 1));

    expect(await settled).toEqual({ error: reason, turns: 0 });
  });

  it("rejects with the error of a hook that throws, and ends the thread", async () => {
    const site = await startSite({ "/": page("Home", "/a", "/b"), "/a": undefined, "/b": page("B") });
    const failure = new Error("full");
    const onProgress = vi.fn(() => {
      throw failure;
    });
    const uncaught = vi.fn();
    process.on("uncaughtException", uncaught);
    onTestFinished(() => void process.off("uncaughtException", uncaught));

    const crawling = createThreadedCrawler(OPTIONS).crawl(site.url, { ...hooks(), onProgress });

    await expect(crawling).rejects.toBe(failure);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(uncaught).not.toHaveBeenCalled();
  });

  it("reports nothing after the result", async () => {
    const code = `import { parentPort } from "node:worker_threads";
      parentPort.postMessage({ type: "result", result: { pages: [], pagesFound: 0, warnings: [] } });
      parentPort.postMessage({ type: "progress", found: 9, read: 9 });
      setInterval(() => {}, 1_000);`;
    const own = hooks();

    await createThreadedCrawler(OPTIONS, { entry: threadWith(code) }).crawl("https://spa.example/", own);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(own.onProgress).not.toHaveBeenCalled();
  });

  it("shows the thread the variables that Node.js reads, and no other", async () => {
    vi.stubEnv("OPENAI_API_KEY", "secret");
    vi.stubEnv("JANUA_ADMIN_API_KEY", "secret");
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
    vi.stubEnv("NODE_EXTRA_CA_CERTS", undefined);
    vi.stubEnv("NODE_USE_SYSTEM_CA", undefined);
    vi.stubEnv("NODE_OPTIONS", "--no-deprecation");
    const code = `import { parentPort } from "node:worker_threads";
      const warnings = Object.keys(process.env).sort();
      parentPort.postMessage({ type: "result", result: { pages: [], pagesFound: 0, warnings } });`;

    const { warnings } = await createThreadedCrawler(OPTIONS, { entry: threadWith(code) }).crawl(
      "https://spa.example/",
      hooks(),
    );

    expect(warnings).toEqual(["NODE_OPTIONS", "NODE_TLS_REJECT_UNAUTHORIZED"]);
  });

  it("shows the thread no variable of a file that Node.js loads again for it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "janua-test-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const crawlerFile = (name: string) => new URL(`../src/clients/crawler/${name}.js`, import.meta.url).href;
    // The real thread, but what it sends is replaced with the names of the variables it has by then.
    const entry = threadWith(`import { parentPort } from "node:worker_threads";
      const send = parentPort.postMessage.bind(parentPort);
      parentPort.postMessage = () =>
        send({ type: "result", result: { pages: [], pagesFound: 0, warnings: Object.keys(process.env) } });
      await import("${crawlerFile("crawl-worker")}");`);
    const options = { ...OPTIONS, allowPrivateNetwork: false };
    writeFileSync(join(folder, ".env"), "MADE_UP_SECRET=secret\n");
    writeFileSync(
      join(folder, "server.mjs"),
      `import { createThreadedCrawler } from "${crawlerFile("threaded-crawler")}";
      const crawler = createThreadedCrawler(${JSON.stringify(options)}, { entry: new URL("${entry.href}") });
      const hooks = { signal: new AbortController().signal, onProgress() {} };
      const { warnings } = await crawler.crawl("http://127.0.0.1/", hooks);
      console.log(JSON.stringify({ server: process.env.MADE_UP_SECRET, thread: warnings }));`,
    );

    const { stdout } = await promisify(execFile)(
      process.execPath,
      [`--env-file=${join(folder, ".env")}`, "--import", import.meta.resolve("tsx"), join(folder, "server.mjs")],
      { env: { PATH: process.env.PATH } },
    );

    expect(JSON.parse(stdout)).toEqual({ server: "secret", thread: [] });
  });

  it("refuses a private address inside the thread", async () => {
    const site = await startSite({ "/": page("Home") });
    const crawler = createThreadedCrawler({ ...OPTIONS, allowPrivateNetwork: false });

    await expect(crawler.crawl(site.url, hooks())).rejects.toThrow(
      new CrawlError(
        `${site.url}/ could not be read: it is on a private network (JANUA_CRAWL_ALLOW_PRIVATE_NETWORK allows that)`,
      ),
    );
    expect(site.requests).toEqual([]);
  });

  it("does not follow a page to a private address inside the thread", async () => {
    const hosts: string[] = [];
    const server = http.createServer((request, response) => {
      hosts.push(request.headers.host!.split(":")[0]!);
      if (request.url === "/moved") response.writeHead(302, { Location: "http://inside.example/secret" }).end();
      else if (request.url === "/") response.setHeader("Content-Type", "text/html").end(page("Home", "/moved"));
      else response.writeHead(404).end();
    });
    servers.push(server);
    const port = await listen(server);
    // The real crawler, in a thread whose names lead to made-up addresses and whose connections all lead to this machine.
    const crawlWorker = new URL("../src/clients/crawler/crawl-worker.js", import.meta.url).href;
    const entry = threadWith(`import dns from "node:dns";
      import http from "node:http";
      const addresses = { "site.example": "${PUBLIC_ADDRESS}", "inside.example": "10.0.0.5" };
      dns.lookup = (name, _options, callback) => callback(null, [{ address: addresses[name], family: 4 }]);
      const connect = http.Agent.prototype.createConnection;
      const lookup = (_name, { all }, callback) =>
        all ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4);
      http.Agent.prototype.createConnection = function (options, ...rest) {
        return connect.call(this, { ...options, lookup }, ...rest);
      };
      await import("${crawlWorker}");`);
    const crawler = createThreadedCrawler({ ...OPTIONS, allowPrivateNetwork: false }, { entry });

    const { pages, warnings } = await crawler.crawl(`http://site.example:${port}/`, hooks());

    expect(pages.map(({ title }) => title)).toEqual(["Home"]);
    expect(warnings[0]).toContain("/moved was skipped: it is on a private network");
    expect(new Set(hosts)).toEqual(new Set(["site.example"]));
  });
});
