import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrawlError } from "../src/clients/crawler/crawler-client.js";
import { htmlToText } from "../src/clients/crawler/html-to-text.js";
import { closeDatabase, openDatabase } from "../src/db/database.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
import { FakeCrawler, fakePage } from "./fake-crawler.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { createTestApp, type TestAppOverrides } from "./test-app.js";

const URL = "https://spa.example/";
const MASSAGE = fakePage("/massage", "A massage costs $80.");
const SAUNA = fakePage("/sauna", "A sauna costs $20.");

function setUp(overrides: TestAppOverrides = {}) {
  const crawler = new FakeCrawler();
  const { db, services } = createTestApp({ crawler, ...overrides });
  const { sourceService, knowledgeService } = services;
  const sourceDao = createSourceDao(db);
  const passageDao = createPassageDao(db);

  /** The crawl with this number, counted from 0, once it has started. */
  const crawl = (index: number) =>
    vi.waitFor(() => {
      expect(crawler.crawls.length).toBeGreaterThan(index);
      return crawler.crawls[index];
    });
  const source = (id: string) => sourceDao.get(id)!;
  /** The source once it is no longer waiting or being read. */
  const settled = (id: string) =>
    vi.waitFor(() => {
      expect(source(id).status).toMatch(/ready|failed/);
      return source(id);
    });
  /** A website that was read, with the given pages. */
  const addRead = async (pages = [MASSAGE], url = URL) => {
    const { id } = sourceService.addWebsite(url);
    const started = await crawl(crawler.crawls.length - 1);
    started.finish(pages);
    return settled(id);
  };
  const find = (question: string) => passageDao.searchByWords(question, 20).map(({ passage }) => passage.content);
  return {
    ...{ db, crawler, sourceService, knowledgeService, sourceDao, passageDao },
    ...{ crawl, source, settled, addRead, find },
  };
}

/** Long enough for a job that wrongly goes on to show it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function manyPassages(count: number, prefix = "Item") {
  return fakePage("/many", ...Array.from({ length: count }, (_, index) => `${prefix} ${index}`));
}

let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading a website", () => {
  it("goes from waiting to reading to ready, with the crawler's warnings", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const { sourceService, crawl, source, settled, passageDao } = setUp();

    const added = sourceService.addWebsite("https://spa.example/en?utm_source=x#top");
    expect(added).toMatchObject({
      type: "website",
      name: "spa.example",
      url: "https://spa.example/en",
      status: "waiting",
      passageCount: 0,
    });

    const { url, progress, finish } = await crawl(0);
    expect(url).toBe("https://spa.example/en");
    expect(source(added.id)).toMatchObject({ status: "reading", pagesFound: 0, pagesRead: 0 });
    progress(3, 1);
    expect(source(added.id)).toMatchObject({ status: "reading", pagesFound: 3, pagesRead: 1 });
    vi.advanceTimersByTime(1_000);
    progress(3, 2);
    expect(source(added.id)).toMatchObject({ pagesFound: 3, pagesRead: 2 });

    finish([MASSAGE, SAUNA], { pagesFound: 3, warnings: ["One page was skipped"] });
    expect(await settled(added.id)).toMatchObject({
      status: "ready",
      pagesFound: 3,
      pagesRead: 2,
      passageCount: 2,
      warnings: ["One page was skipped"],
    });
    expect(passageDao.searchByWords("sauna", 20)).toMatchObject([
      { passage: { pageUrl: SAUNA.url, pageTitle: SAUNA.title, content: "A sauna costs $20." } },
    ]);
    expect(log).not.toHaveBeenCalled();
  });

  it("writes the progress at most once a second", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const { sourceService, crawl, source } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const { progress } = await crawl(0);

    progress(10, 1);
    vi.advanceTimersByTime(999);
    progress(10, 5);
    expect(source(id).pagesRead).toBe(1);
    vi.advanceTimersByTime(1);
    progress(10, 6);
    expect(source(id).pagesRead).toBe(6);
  });

  it("fails with the crawler's message", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).fail(new CrawlError("The site did not answer"));

    expect(await settled(id)).toMatchObject({ status: "failed", error: "The site did not answer", warnings: [] });
  });

  it("keeps the final numbers of pages when it fails, also those that were not written while it was read", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const { progress, fail } = await crawl(0);

    progress(10, 1);
    progress(12, 7);
    fail(new CrawlError("The site did not answer"));

    expect(await settled(id)).toMatchObject({ status: "failed", pagesFound: 12, pagesRead: 7 });
  });

  it("keeps the numbers of the finished crawl when a page still arrives after it", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const { progress, finish } = await crawl(0);

    finish([MASSAGE, SAUNA], { pagesFound: 5 });
    // After the crawl has been taken over, and before its passages are stored.
    await Promise.resolve();
    await Promise.resolve();
    progress(9, 9);

    expect(await settled(id)).toMatchObject({ status: "ready", pagesFound: 5, pagesRead: 2 });
  });

  it("does not show the text of an unexpected error, and logs that there was one", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).fail(new TypeError("secret detail"));

    const { status, error } = await settled(id);
    expect(status).toBe("failed");
    expect(error).toBe("Something went wrong in Janua while reading the website");
    expect(log.mock.calls.join()).toContain("knowledge.crawl_failed");
    expect(log.mock.calls.join()).not.toContain("secret");
  });

  it("fails when no page has readable text", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).finish([], { pagesFound: 1, warnings: ["nearly empty"] });

    expect(await settled(id)).toMatchObject({
      status: "failed",
      pagesFound: 1,
      pagesRead: 0,
      error:
        "No readable text was found on this website. Pages that only show their content after running JavaScript cannot be read.",
    });
  });

  it("reads one website at a time, in the order they were added, also after one fails", async () => {
    const { sourceService, crawler, crawl, source, settled } = setUp();
    const ids = ["a", "b", "c"].map((name) => sourceService.addWebsite(`https://${name}.example/`).id);
    await crawl(0);
    await settle();
    expect(crawler.crawls).toHaveLength(1);
    expect(ids.map((id) => source(id).status)).toEqual(["reading", "waiting", "waiting"]);

    crawler.crawls[0].fail(new CrawlError("No"));
    await crawl(1);
    expect(ids.map((id) => source(id).status)).toEqual(["failed", "reading", "waiting"]);

    crawler.crawls[1].finish([MASSAGE]);
    (await crawl(2)).finish([SAUNA]);
    await settled(ids[2]);
    expect(crawler.crawls.map(({ url }) => url)).toEqual([
      "https://a.example/",
      "https://b.example/",
      "https://c.example/",
    ]);
  });

  it("stores a text that several pages have once", async () => {
    const { addRead } = setUp();
    const footer = "Open every day.";

    const { passageCount } = await addRead([
      fakePage("/a", footer),
      { ...fakePage("/b"), sections: [{ heading: "Contact", text: footer }] },
    ]);

    // The same text under another heading says something else.
    expect(passageCount).toBe(2);
    const again = setUp();
    expect((await again.addRead([fakePage("/a", footer), fakePage("/b", footer)])).passageCount).toBe(1);
  });

  it("keeps the first 2,000 passages of a website, and says so", async () => {
    const { addRead, sourceService } = setUp();

    const { status, passageCount, warnings } = await addRead([manyPassages(1_999), manyPassages(3, "More")]);

    expect({ status, passageCount }).toEqual({ status: "ready", passageCount: 2_000 });
    expect(warnings).toEqual(["Only the first 2,000 passages of this website are used"]);
    sourceService.stop();
  });

  it("gives no such warning for exactly 2,000 passages", async () => {
    const { addRead } = setUp();

    expect(await addRead([manyPassages(2_000)])).toMatchObject({ passageCount: 2_000, warnings: [] });
  });

  it("fails when all sources together would pass 10,000 passages, not counting those it replaces", async () => {
    const { addRead, sourceDao, passageDao, sourceService, crawl, settled } = setUp();
    const website = await addRead([MASSAGE, SAUNA]);
    const big = sourceDao.create({ type: "text", name: "Big", text: "big", status: "ready" });
    passageDao.replaceForSource(
      big.id,
      Array.from({ length: 9_998 }, (_, index) => ({ pageTitle: "Big", heading: "", content: `Item ${index}` })),
    );

    sourceService.recrawl(website.id);
    (await crawl(1)).finish([MASSAGE, SAUNA]);
    expect(await settled(website.id)).toMatchObject({ status: "ready", passageCount: 2, warnings: [] });

    const other = sourceService.addWebsite("https://other.example/");
    (await crawl(2)).finish([MASSAGE]);
    const { status, error, passageCount } = await settled(other.id);
    expect({ status, passageCount }).toEqual({ status: "failed", passageCount: 0 });
    expect(error).toContain("10,000 passages");
  });

  it("stores little for a page whose title and heading are enormous", async () => {
    const { addRead, passageDao } = setUp();
    const text = Array.from(
      { length: 11_000 },
      (_, index) => `Sentence number ${index} is about sails and ropes, and one of very many.`,
    );
    const html = `<title>${"t".repeat(500_000)}</title><h2>${"h ".repeat(150_000)}</h2><p>${text.join(" ")}</p>`;
    const page = await htmlToText(html, new AbortController().signal);

    const { id, passageCount } = await addRead([{ ...SAUNA, title: page.title, sections: page.sections }]);

    expect(passageCount).toBeGreaterThan(500);
    const stored = passageDao.listToEmbed(id, "any");
    const characters = stored.map(
      ({ pageTitle, heading, content }) => pageTitle.length + heading.length + content.length,
    );
    expect(characters.reduce((sum, count) => sum + count, 0)).toBeLessThan(2_000_000);
  });

  it("names a website by its host, cut to 200 characters", () => {
    const { sourceService } = setUp();
    const host = `${Array.from({ length: 4 }, () => "a".repeat(60)).join(".")}.com`;

    expect(sourceService.addWebsite(`https://${host}/`).name).toBe(`${host.slice(0, 199)}…`);
  });

  it("is ready with a warning when embedding fails", async () => {
    const llm = new FakeEmbedder();
    llm.failure = new Error("down");
    const { addRead, source } = setUp({ llm });

    const { id } = await addRead();

    await vi.waitFor(() => expect(source(id).warnings).toHaveLength(1));
    expect(source(id)).toMatchObject({
      status: "ready",
      passageCount: 1,
      warnings: [expect.stringMatching(/^Search by meaning is off for this source: /)],
    });
  });

  it("gives the passages their vectors", async () => {
    const { addRead, passageDao } = setUp({ llm: new FakeEmbedder() });

    await addRead();

    await vi.waitFor(() => expect(passageDao.hasVectors("text-embedding-3-small")).toBe(true));
  });

  it("stores no passages when it cannot queue the making of their vectors", async () => {
    const { db, sourceService, crawl, settled, passageDao } = setUp({ llm: new FakeEmbedder() });
    db.run(sql`CREATE TRIGGER fail BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'full'); END`);
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).finish([MASSAGE]);

    expect(await settled(id)).toMatchObject({ status: "failed", passageCount: 0 });
    expect(passageDao.countAll()).toBe(0);
  });

  it("keeps the demo content in answers until the first reading has succeeded", async () => {
    const { sourceService, knowledgeService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const { finish } = await crawl(0);
    expect(knowledgeService.demoLeftOut()).toBe(false);

    finish([MASSAGE]);
    await settled(id);
    expect(knowledgeService.demoLeftOut()).toBe(true);

    sourceService.recrawl(id);
    await crawl(1);
    expect(knowledgeService.demoLeftOut()).toBe(true);
  });
});

describe("reading a website again", () => {
  it("answers from the old passages until the new ones are stored", async () => {
    const { addRead, sourceService, crawl, settled, find } = setUp();
    const { id, updatedAt } = await addRead();
    await settle();

    expect(sourceService.recrawl(id)).toMatchObject({ status: "waiting", passageCount: 1, updatedAt });
    const { finish } = await crawl(1);
    expect(find("massage")).toHaveLength(1);

    finish([SAUNA]);
    const read = await settled(id);
    expect(read).toMatchObject({ status: "ready", passageCount: 1, warnings: [] });
    expect(read.updatedAt > updatedAt).toBe(true);
    expect(find("massage")).toEqual([]);
    expect(find("sauna")).toHaveLength(1);
  });

  it("keeps the old passages when it fails, and says so until one succeeds", async () => {
    const { addRead, sourceService, crawl, settled, find } = setUp();
    const { id, updatedAt } = await addRead([MASSAGE, SAUNA]);

    for (const [index, reason] of ["It did not answer", "It answered with HTTP 500"].entries()) {
      sourceService.recrawl(id);
      const { progress, fail } = await crawl(index + 1);
      progress(40, 17);
      fail(new CrawlError(reason));

      const source = await settled(id);
      expect(source).toMatchObject({
        status: "ready",
        warnings: [`The last re-crawl failed: ${reason}`],
        ...{ pagesFound: 2, pagesRead: 2, passageCount: 2, updatedAt },
      });
      expect(source.error).toBeUndefined();
      expect(find("massage")).toHaveLength(1);
    }

    sourceService.recrawl(id);
    (await crawl(3)).finish([MASSAGE]);
    expect((await settled(id)).warnings).toEqual([]);
  });

  it("keeps the old passages when storing the new ones fails", async () => {
    const { db, addRead, sourceService, crawl, settled, find } = setUp();
    const { id } = await addRead();
    db.run(sql`CREATE TRIGGER fail BEFORE INSERT ON knowledge_passages BEGIN SELECT RAISE(ABORT, 'full'); END`);

    sourceService.recrawl(id);
    (await crawl(1)).finish([SAUNA]);

    expect(await settled(id)).toMatchObject({ status: "ready", passageCount: 1 });
    expect(find("massage")).toHaveLength(1);
  });

  it("reads a website that failed again", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    (await crawl(0)).fail(new CrawlError("No"));
    await settled(id);

    const waiting = sourceService.recrawl(id);
    expect(waiting.status).toBe("waiting");
    expect(waiting.error).toBeUndefined();
    (await crawl(1)).finish([MASSAGE]);

    expect((await settled(id)).status).toBe("ready");
  });

  it("does nothing for a website that is already waiting or being read", async () => {
    const { sourceService, crawler, crawl, settled } = setUp();
    const first = sourceService.addWebsite("https://a.example/");
    const second = sourceService.addWebsite("https://b.example/");
    await crawl(0);

    expect(sourceService.recrawl(first.id).status).toBe("reading");
    expect(sourceService.recrawl(second.id).status).toBe("waiting");

    crawler.crawls[0].finish([MASSAGE]);
    (await crawl(1)).finish([SAUNA]);
    await settled(second.id);
    await settle();
    expect(crawler.crawls).toHaveLength(2);
  });

  it("can be asked for while the passages of the last reading are still being embedded", async () => {
    const llm = new FakeEmbedder();
    llm.delayMs = 50;
    const { addRead, sourceService, crawl } = setUp({ llm });
    const { id } = await addRead();

    expect(sourceService.recrawl(id).status).toBe("waiting");

    expect((await crawl(1)).url).toBe(URL);
  });
});

describe("deleting a website", () => {
  it("stops reading it, leaves none of its passages, and goes on with the next", async () => {
    const { sourceService, crawl, sourceDao, passageDao, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const next = sourceService.addWebsite("https://next.example/");
    const { signal, progress, finish } = await crawl(0);

    sourceService.delete(id);
    expect(signal.aborted).toBe(true);
    progress(5, 5);
    finish([MASSAGE]);

    (await crawl(1)).finish([SAUNA]);
    await settled(next.id);
    expect(sourceDao.get(id)).toBeUndefined();
    expect(passageDao.countAll()).toBe(1);
    expect(log).not.toHaveBeenCalled();
  });

  it("leaves no passage when it is deleted right after the crawl has ended", async () => {
    const { sourceService, crawl, passageDao } = setUp();
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).finish([MASSAGE]);
    sourceService.delete(id);

    await settle();
    expect(passageDao.countAll()).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("does not read one that was still waiting", async () => {
    const { sourceService, crawler, crawl } = setUp();
    sourceService.addWebsite("https://a.example/");
    const waiting = sourceService.addWebsite("https://b.example/");
    sourceService.delete(waiting.id);

    (await crawl(0)).finish([MASSAGE]);

    await settle();
    expect(crawler.crawls).toHaveLength(1);
  });
});

describe("stopping and starting the server", () => {
  it("stops the crawl and writes nothing more, so that the source is read again at the next start", async () => {
    const db = openDatabase(":memory:");
    const before = setUp({ db });
    const first = before.sourceService.addWebsite("https://a.example/");
    const second = before.sourceService.addWebsite("https://b.example/");
    const { signal, progress } = await before.crawl(0);
    progress(9, 4);

    before.sourceService.stop();
    expect(signal.aborted).toBe(true);
    await settle();
    expect(before.crawler.crawls).toHaveLength(1);
    expect([first, second].map(({ id }) => before.source(id).status)).toEqual(["reading", "waiting"]);
    expect(log).not.toHaveBeenCalled();

    const after = setUp({ db });
    after.sourceService.resumeUnfinished();
    (await after.crawl(0)).finish([MASSAGE]);
    (await after.crawl(1)).finish([SAUNA]);
    await after.settled(second.id);
    expect(after.crawler.crawls.map(({ url }) => url)).toEqual(["https://a.example/", "https://b.example/"]);
    expect(after.source(first.id)).toMatchObject({ status: "ready", passageCount: 1 });
  });

  it("logs a database error when it looks for unfinished websites, and does not throw", () => {
    const { db, sourceService } = setUp();
    closeDatabase(db);

    expect(() => sourceService.resumeUnfinished()).not.toThrow();

    expect(log.mock.calls.join()).toContain("knowledge.resume_failed");
  });

  it("does not touch the database after it was stopped", async () => {
    const { db, sourceService, crawl } = setUp();
    sourceService.addWebsite(URL);
    const { progress } = await crawl(0);

    sourceService.stop();
    closeDatabase(db);
    progress(2, 1);

    await settle();
    expect(log).not.toHaveBeenCalled();
  });

  it("puts a re-crawl that was cut off back in the queue, with the old passages in use", async () => {
    const db = openDatabase(":memory:");
    const before = setUp({ db });
    const { id } = await before.addRead();
    before.sourceService.recrawl(id);
    (await before.crawl(1)).progress(9, 4);
    before.sourceService.stop();

    const after = setUp({ db });
    const other = after.sourceService.addWebsite("https://other.example/");
    const { finish } = await after.crawl(0);
    after.sourceService.resumeUnfinished();
    expect(after.source(id)).toMatchObject({ status: "waiting", pagesFound: 0, pagesRead: 0, passageCount: 1 });
    expect(after.find("massage")).toHaveLength(1);

    finish([SAUNA]);
    (await after.crawl(1)).fail(new CrawlError("It did not answer"));
    expect(await after.settled(id)).toMatchObject({
      status: "ready",
      passageCount: 1,
      warnings: ["The last re-crawl failed: It did not answer"],
    });
    expect(after.source(other.id).status).toBe("ready");
    expect(after.crawler.crawls).toHaveLength(2);
  });
});
