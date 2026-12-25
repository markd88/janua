import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrawlError } from "../src/clients/crawler/crawler-client.js";
import { htmlToText } from "../src/clients/crawler/html-to-text.js";
import { closeDatabase, openDatabase } from "../src/db/database.js";
import type { Job } from "../src/job/job-types.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
import { FakeCrawler, fakePage } from "./fake-crawler.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { createFakeJobClock } from "./fake-job-clock.js";
import { submitLead } from "./lead-fixtures.js";
import { createTestApp, type TestAppOverrides } from "./test-app.js";

const URL = "https://spa.example/";
const MASSAGE = fakePage("/massage", "A massage costs $80.");
const SAUNA = fakePage("/sauna", "A sauna costs $20.");

function setUp(overrides: TestAppOverrides = {}) {
  const crawler = new FakeCrawler();
  const { db, services } = createTestApp({ crawler, ...overrides });
  const { jobService, sourceService, knowledgeService } = services;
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
    const index = crawler.crawls.length;
    const { id } = sourceService.addWebsite(url);
    const started = await crawl(index);
    started.finish(pages);
    return settled(id);
  };
  /** The websites that are still to be read. */
  const jobs = () =>
    db.$client.prepare("SELECT key, attempts FROM jobs WHERE kind = 'source_read' ORDER BY rowid").all() as Array<
      Pick<Job, "key" | "attempts">
    >;
  const find = (question: string) => passageDao.searchByWords(question, 20).map(({ passage }) => passage.content);
  return {
    ...{ db, crawler, jobService, sourceService, knowledgeService, sourceDao, passageDao },
    ...{ crawl, source, settled, jobs, addRead, find },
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

  it("goes on reading when the progress cannot be written, and logs that", async () => {
    const { db, sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    const { progress, finish } = await crawl(0);
    db.run(sql`CREATE TRIGGER fail BEFORE UPDATE ON knowledge_sources BEGIN SELECT RAISE(ABORT, 'full'); END`);

    expect(() => progress(3, 1)).not.toThrow();

    expect(log.mock.calls.join()).toContain("knowledge.progress_failed");
    db.run(sql`DROP TRIGGER fail`);
    finish([MASSAGE]);
    expect(await settled(id)).toMatchObject({ status: "ready", passageCount: 1 });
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
    const { addRead } = setUp();

    const { status, passageCount, warnings } = await addRead([manyPassages(1_999), manyPassages(3, "More")]);

    expect({ status, passageCount }).toEqual({ status: "ready", passageCount: 2_000 });
    expect(warnings).toEqual(["Only the first 2,000 passages of this website are used"]);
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
    const page = htmlToText(html);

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
    db.run(
      sql`CREATE TRIGGER fail BEFORE INSERT ON jobs WHEN NEW.kind = 'embedding' BEGIN SELECT RAISE(ABORT, 'full'); END`,
    );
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

describe("the job of a website", () => {
  it("is there from the moment the website is added until it is read", async () => {
    const { sourceService, crawl, settled, jobs } = setUp();

    const { id } = sourceService.addWebsite(URL);
    expect(jobs()).toEqual([{ key: id, attempts: 0 }]);
    const { finish } = await crawl(0);
    expect(jobs()).toEqual([{ key: id, attempts: 0 }]);
    finish([MASSAGE]);
    await settled(id);

    expect(jobs()).toEqual([]);
  });

  it("ends when the website could not be read, so that Janua does not try again by itself", async () => {
    const { sourceService, crawl, settled, jobs } = setUp();
    const { id } = sourceService.addWebsite(URL);

    (await crawl(0)).fail(new CrawlError("The site did not answer"));

    expect((await settled(id)).status).toBe("failed");
    expect(jobs()).toEqual([]);
  });

  it("is stored together with the website, or neither is", () => {
    const { db, sourceService, sourceDao } = setUp();
    db.run(sql`CREATE TRIGGER refuse BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'full'); END`);

    expect(() => sourceService.addWebsite(URL)).toThrow();

    expect(sourceDao.list()).toEqual([]);
  });

  it("is stored together with the new status when a website is read again, or neither is", async () => {
    const { db, addRead, sourceService, source } = setUp();
    const { id } = await addRead();
    db.run(sql`CREATE TRIGGER refuse BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'full'); END`);

    expect(() => sourceService.recrawl(id)).toThrow();

    expect(source(id).status).toBe("ready");
  });

  it("is deleted together with the website", async () => {
    const { sourceService, crawl, jobs } = setUp();
    const ids = ["a", "b"].map((name) => sourceService.addWebsite(`https://${name}.example/`).id);
    await crawl(0);

    for (const id of ids) sourceService.delete(id);

    expect(jobs()).toEqual([]);
  });

  it("does not hold up a lead", async () => {
    const notify = vi.fn(async () => undefined);
    const crawler = new FakeCrawler();
    const { app, services } = createTestApp({
      crawler,
      notify,
      webhookUrl: "https://hooks.example/leads",
    });
    services.sourceService.addWebsite(URL);
    await vi.waitFor(() => expect(crawler.crawls).toHaveLength(1));

    await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });
    await services.jobService.whenIdle("lead_delivery");

    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("stores the result later, without reading again, when neither it nor a failure can be stored at first", async () => {
    const time = createFakeJobClock();
    const { db, crawler, sourceService, crawl, source, settled, jobs } = setUp({ jobClock: time.clock });
    const { id } = sourceService.addWebsite(URL);
    const { finish } = await crawl(0);
    db.run(sql`CREATE TRIGGER fail BEFORE UPDATE ON knowledge_sources BEGIN SELECT RAISE(ABORT, 'full'); END`);

    finish([MASSAGE]);
    await time.advance(9_999);
    expect(source(id)).toMatchObject({ status: "reading", passageCount: 0 });
    expect(jobs()).toEqual([{ key: id, attempts: 0 }]);

    db.run(sql`DROP TRIGGER fail`);
    await time.advance(1);
    expect(await settled(id)).toMatchObject({ status: "ready", passageCount: 1 });
    expect(crawler.crawls).toHaveLength(1);
    expect(jobs()).toEqual([]);
  });

  it("leaves no error behind when a full database refuses the result at first and takes it later", async () => {
    const time = createFakeJobClock();
    const { db, sourceService, crawl, source, jobs } = setUp({ jobClock: time.clock });
    const { id } = sourceService.addWebsite(URL);
    const { finish } = await crawl(0);
    const sqlite = db.$client;
    sqlite.pragma(`max_page_count = ${Number(sqlite.pragma("page_count", { simple: true })) + 50}`);

    // There is space for the passage, and none for the warning. When a statement that changes one row finds no space,
    // SQLite rolls back the whole transaction. The failure is then stored outside of it, and the job is not settled.
    const warning = "x".repeat(1_000_000);
    finish([MASSAGE], { warnings: [warning] });
    await vi.waitFor(() => expect(source(id).status).toBe("failed"));
    expect(source(id).error).toBe("Something went wrong in Janua while reading the website");
    expect(jobs()).toEqual([{ key: id, attempts: 0 }]);

    sqlite.pragma("max_page_count = 1000000");
    await time.advance(10_000);
    expect(source(id)).toMatchObject({ status: "ready", passageCount: 1, warnings: [warning] });
    expect(source(id).error).toBeUndefined();
    expect(jobs()).toEqual([]);
  });

  it("waits without holding up the next website when the website cannot be loaded", async () => {
    const { db, sourceService, crawl, settled, jobs } = setUp();
    const [, broken, next] = ["a", "b", "c"].map((name) => sourceService.addWebsite(`https://${name}.example/`).id);
    const { finish } = await crawl(0);
    db.run(sql`UPDATE knowledge_sources SET warnings = 'not JSON' WHERE id = ${broken}`);

    finish([MASSAGE]);
    const { url, finish: finishNext } = await crawl(1);
    expect(url).toBe("https://c.example/");
    finishNext([SAUNA]);

    expect((await settled(next)).status).toBe("ready");
    expect(jobs()).toEqual([{ key: broken, attempts: 1 }]);
  });

  it("does not stop the next website when the website was deleted by another program", async () => {
    const { db, sourceService, crawl, settled, jobs } = setUp();
    const gone = sourceService.addWebsite("https://gone.example/");
    db.run(sql`DELETE FROM knowledge_sources WHERE id = ${gone.id}`);
    const next = sourceService.addWebsite("https://next.example/");

    const { url, finish } = await crawl(0);
    expect(url).toBe("https://next.example/");
    finish([MASSAGE]);

    expect((await settled(next.id)).status).toBe("ready");
    expect(jobs()).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("why the last reading failed", () => {
  it("is given for a first reading, and until the next good one", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    (await crawl(0)).fail(new CrawlError("The site did not answer"));
    expect((await settled(id)).readFailure).toBe("The site did not answer");
    expect(sourceService.list().sources[0].readFailure).toBe("The site did not answer");

    sourceService.recrawl(id);
    (await crawl(1)).finish([MASSAGE]);
    expect((await settled(id)).readFailure).toBeUndefined();
  });

  it("is given without the words of the warning when the earlier passages are still in use", async () => {
    const { addRead, sourceService, crawl, settled } = setUp();
    const { id } = await addRead();
    sourceService.recrawl(id);
    (await crawl(1)).fail(new CrawlError("It answered with HTTP 500"));
    expect(await settled(id)).toMatchObject({
      status: "ready",
      readFailure: "It answered with HTTP 500",
      warnings: ["The last re-crawl failed: It answered with HTTP 500"],
    });

    sourceService.recrawl(id);
    (await crawl(2)).finish([MASSAGE]);
    expect((await settled(id)).readFailure).toBeUndefined();
  });

  it("is not another warning", async () => {
    const { sourceService, crawl, settled } = setUp();
    const { id } = sourceService.addWebsite(URL);
    (await crawl(0)).finish([MASSAGE], { warnings: ["A page was too large"] });

    expect(await settled(id)).toMatchObject({ warnings: ["A page was too large"] });
    expect((await settled(id)).readFailure).toBeUndefined();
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

    void before.jobService.stop();
    expect(signal.aborted).toBe(true);
    await settle();
    expect(before.crawler.crawls).toHaveLength(1);
    expect([first, second].map(({ id }) => before.source(id).status)).toEqual(["reading", "waiting"]);
    expect(log).not.toHaveBeenCalled();

    const after = setUp({ db });
    (await after.crawl(0)).finish([MASSAGE]);
    (await after.crawl(1)).finish([SAUNA]);
    await after.settled(second.id);
    expect(after.crawler.crawls.map(({ url }) => url)).toEqual(["https://a.example/", "https://b.example/"]);
    expect(after.source(first.id)).toMatchObject({ status: "ready", passageCount: 1 });
  });

  it("logs a database error when it looks for unfinished websites, and does not throw", () => {
    const { db, jobService } = setUp();
    closeDatabase(db);

    expect(() => jobService.start()).not.toThrow();

    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)) as object);
    expect(lines).toContainEqual(expect.objectContaining({ event: "job.interrupted", kind: "source_read" }));
  });

  it("does not touch the database after it was stopped", async () => {
    const { db, jobService, sourceService, crawl } = setUp();
    sourceService.addWebsite(URL);
    const { progress } = await crawl(0);

    void jobService.stop();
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
    void before.jobService.stop();

    const after = setUp({ db });
    const other = after.sourceService.addWebsite("https://other.example/");
    expect(after.source(id)).toMatchObject({ status: "waiting", pagesFound: 0, pagesRead: 0, passageCount: 1 });
    expect(after.find("massage")).toHaveLength(1);

    (await after.crawl(0)).fail(new CrawlError("It did not answer"));
    expect(await after.settled(id)).toMatchObject({
      status: "ready",
      passageCount: 1,
      warnings: ["The last re-crawl failed: It did not answer"],
    });
    (await after.crawl(1)).finish([SAUNA]);
    expect((await after.settled(other.id)).status).toBe("ready");
    expect(after.crawler.crawls).toHaveLength(2);
  });

  it("gives every unfinished website a job at the start, the one being read first", async () => {
    const db = openDatabase(":memory:");
    const sourceDao = createSourceDao(db);
    // As a version without the table of jobs left them.
    const add = (name: string, status: "waiting" | "reading" | "ready") =>
      sourceDao.create({ type: "website", name, url: `https://${name}.example/`, status }).id;
    const waiting = add("waiting", "waiting");
    const reading = add("reading", "reading");
    add("ready", "ready");
    sourceDao.setState(reading, { pagesFound: 9, pagesRead: 4 });

    const { crawl, crawler, source, settled } = setUp({ db });
    (await crawl(0)).finish([MASSAGE]);
    await settled(reading);
    (await crawl(1)).finish([SAUNA]);
    await settled(waiting);

    expect(crawler.crawls.map(({ url }) => url)).toEqual(["https://reading.example/", "https://waiting.example/"]);
    expect(source(reading)).toMatchObject({ status: "ready", pagesFound: 1, pagesRead: 1 });
  });
});
