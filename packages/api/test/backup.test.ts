import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { serve } from "@hono/node-server";
import SqliteDatabase from "better-sqlite3";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AppConfig } from "../src/common/config/config-types.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { openEarlierVersion } from "./earlier-database.js";
import { adminHeaders, createTestApp, testConfig, TEST_ADMIN_API_KEY } from "./test-app.js";

const PATH = "/api/admin/backup";
const init = { headers: adminHeaders() };

/** A database in a file, as on a server, that takes many steps to copy. */
function createServer() {
  const config = testConfig({ JANUA_ADMIN_API_KEY: TEST_ADMIN_API_KEY });
  const db = openDatabase(config.databasePath);
  onTestFinished(() => void db.$client.close());
  const insert = db.$client.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  db.$client.transaction(() => {
    for (let index = 0; index < 1_000; index += 1) insert.run(`filler_${index}`, "x".repeat(4_000));
  })();
  return { ...createTestApp({ config, db }), config };
}

type Copy = Database["$client"]["backup"];
type Progress = Parameters<NonNullable<NonNullable<Parameters<Copy>[1]>["progress"]>>[0];

const HOLD = 0;

/**
 * Calls `onStep` after each step of the real copy. The next step copies as many pages as it returns, so `HOLD` keeps
 * the copy where it is. What it throws makes the copy fail there.
 */
function watchCopy(db: Database, onStep: (progress: Progress) => number | void) {
  const copy: Copy = db.$client.backup.bind(db.$client);
  return vi.spyOn(db.$client, "backup").mockImplementation((path, options) =>
    copy(path, {
      progress: (progress) => {
        const pages = options?.progress?.(progress) ?? 100;
        return onStep(progress) ?? pages;
      },
    }),
  );
}

const isHalfway = ({ totalPages, remainingPages }: Progress) => remainingPages < totalPages / 2;

/** Everything next to the database that is not the database. */
function temporaryFiles({ dataDir }: AppConfig): string[] {
  if (!existsSync(dataDir)) return [];
  return readdirSync(dataDir).filter((name) => !/^janua\.db(-wal|-shm)?$/.test(name));
}

function openCopy(content: ArrayBuffer | Buffer): SqliteDatabase.Database {
  const { dataDir } = testConfig();
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "copy.db");
  writeFileSync(file, new Uint8Array(content));
  const copy = new SqliteDatabase(file);
  onTestFinished(() => void copy.close());
  return copy;
}

function submitLead(app: ReturnType<typeof createTestApp>["app"], name: string) {
  const ids = { conversationId: `conversation-${name}`, visitorId: `visitor-${name}` };
  return app.request("/api/lead", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ siteToken: "dev-site-token", ...ids, name, email: `${name}@example.com`, message: "Hi" }),
  });
}

function captureLog() {
  const lines: string[] = [];
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void lines.push(String(line)));
  onTestFinished(() => void vi.restoreAllMocks());
  return lines;
}

/** Reads it to the end, so that it does not go on into the next test. */
async function expectBackup(app: ReturnType<typeof createTestApp>["app"]) {
  const response = await app.request(PATH, init);
  expect(response.status).toBe(200);
  await response.arrayBuffer();
}

async function listen(app: ReturnType<typeof createTestApp>["app"]): Promise<number> {
  const server = serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
  onTestFinished(() => void server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  return (server.address() as AddressInfo).port;
}

describe("the backup", () => {
  it("is a database with the data of this one, also when leads arrive while it is made", async () => {
    const { app, db } = createServer();
    expect((await submitLead(app, "before")).status).toBe(201);
    const order: string[] = [];
    let during: Promise<void> | undefined;
    watchCopy(db, (progress) => {
      if (!isHalfway(progress)) return;
      during ??= submitLead(app, "during").then(({ status }) => void order.push(`lead ${status}`));
      if (order.length === 0) return HOLD;
    });

    const response = await app.request(PATH, init);
    order.push(`backup ${response.status}`);
    const copy = openCopy(await response.arrayBuffer());

    // The server went on answering.
    expect(order).toEqual(["lead 201", "backup 200"]);
    expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(copy.prepare("SELECT count(*) FROM settings WHERE key LIKE 'filler_%'").pluck().get()).toBe(1_000);
    expect(copy.prepare("SELECT name FROM leads ORDER BY name").pluck().all()).toEqual(["before", "during"]);
  });

  it("is sent as a file that is never cached, and says nothing about the server's folders", async () => {
    const { app, config } = createTestApp({ now: () => new Date("2026-03-04T05:06:07.890Z") });

    const response = await app.request(PATH, init);
    const content = Buffer.from(await response.arrayBuffer());

    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/vnd.sqlite3",
      "content-disposition": 'attachment; filename="janua-backup-20260304-050607.db"',
      "cache-control": "no-store",
      "content-length": String(content.length),
    });
    expect(JSON.stringify([...response.headers])).not.toContain(config.dataDir);
    expect(content.includes(config.dataDir)).toBe(false);
    expect(temporaryFiles(config)).toEqual([]);
  });

  it("is refused without a login, and nothing is made", async () => {
    const { app, db, config } = createTestApp();
    const copy = watchCopy(db, () => {});

    const response = await app.request(PATH);

    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("AUTH_INVALID");
    expect(copy).not.toHaveBeenCalled();
    expect(temporaryFiles(config)).toEqual([]);
  });

  it("is not made for a request that wants only the headers", async () => {
    const { app, db } = createTestApp();
    const copy = watchCopy(db, () => {});

    const response = await app.request(PATH, { ...init, method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(copy).not.toHaveBeenCalled();
    await expectBackup(app);
  });
});

describe("the backup after an upgrade", () => {
  const SECRET = "https://hooks.example/services/T0/B0/s3cr3t";
  const MARKER = "maintenance.rewritten_for_0_3";

  /**
   * A database of an earlier version that stored the address as the reason of failed deliveries. Without `isOnLeads`, the
   * leads have been sent again or deleted since, and only the free space of the file has it.
   */
  function createOldDatabase({ migrationCount = 6, isOnLeads = false } = {}): AppConfig {
    const config = testConfig({ JANUA_ADMIN_API_KEY: TEST_ADMIN_API_KEY });
    const { $client: client } = openEarlierVersion(config.databasePath, migrationCount);
    // As every version up to 0.2.0: what is replaced stays in the file.
    client.pragma("secure_delete = OFF");
    const insertLead = client.prepare(
      `INSERT INTO leads (id, name, message, source, status, notification_status, last_notify_error, created_at)
       VALUES (?, 'Ada', '', 'janua-widget', 'new', 'failed', ?, '')`,
    );
    for (let index = 10; index < 60; index += 1) insertLead.run(`lead_${index}`, `Failed to parse URL from ${SECRET}`);
    client.exec(`
      UPDATE leads SET last_notify_error = 'Webhook delivery failed: HTTP 404' WHERE id < 'lead_30';
      DELETE FROM leads WHERE id >= 'lead_50';
      INSERT INTO knowledge_sources (id, type, name, status, warnings, pages_found, pages_read, created_at, updated_at)
        VALUES ('text_1', 'text', 'Notes', 'ready', '[]', 0, 0, '', '');
    `);
    if (!isOnLeads) client.exec("UPDATE leads SET last_notify_error = NULL WHERE id >= 'lead_30'");
    // The first one is deleted, so that the rows have a gap in their numbers.
    const insertPassage = client.prepare(
      `INSERT INTO knowledge_passages (id, source_id, generation, page_title, heading, content)
       VALUES (?, 'text_1', 1, 'Notes', '', ?)`,
    );
    for (const word of ["gap", "parking", "shipping"]) insertPassage.run(word, `All about ${word}.`);
    client.exec("DELETE FROM knowledge_passages WHERE id = 'gap'");
    client.close();
    expect(readFileSync(config.databasePath).includes("s3cr3t")).toBe(true);
    return config;
  }

  /** Starts Janua on the file. `prepare` runs between opening the database and the start. */
  function start(config: AppConfig, prepare: (db: Database) => void = () => {}) {
    const db = openDatabase(config.databasePath);
    onTestFinished(() => void db.$client.close());
    prepare(db);
    const exec = vi.spyOn(db.$client, "exec");
    const { app } = createTestApp({ config, db });
    return { app, db, rewrites: exec.mock.calls.filter(([sql]) => sql === "VACUUM").length };
  }

  /** The lines about the rewrite, from the log and the error log. */
  function captureRewrites() {
    const lines: string[] = [];
    for (const method of ["log", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((line: unknown) => void lines.push(String(line)));
    }
    onTestFinished(() => void vi.restoreAllMocks());
    return () => {
      expect(lines.join()).not.toMatch(/s3cr3t|hooks\.example/);
      return lines.filter((line) => line.includes('"database.rewr')).map((line) => JSON.parse(line) as object);
    };
  }

  const readSetting = (db: Database, key: string) =>
    db.$client.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(key);

  /** Neither the files nor a backup have the address, and the marker is there. */
  async function expectClean({ databasePath }: AppConfig, { app, db }: ReturnType<typeof start>): Promise<Buffer> {
    const response = await app.request(PATH, init);
    const backup = Buffer.from(await response.arrayBuffer());
    expect(backup.includes("s3cr3t")).toBe(false);
    for (const suffix of ["", "-wal", "-shm"]) {
      expect(readFileSync(databasePath + suffix).includes("s3cr3t"), `janua.db${suffix}`).toBe(false);
    }
    expect(readSetting(db, MARKER)).toBeDefined();
    return backup;
  }

  // 6 migrations: 0.2.0. 9: the last commit before leads kept no reason that is not known.
  it.each([
    { migrationCount: 6, isOnLeads: true, count: 20 },
    { migrationCount: 6, isOnLeads: false, count: 0 },
    { migrationCount: 9, isOnLeads: true, count: 20 },
    { migrationCount: 9, isOnLeads: false, count: 0 },
  ])("does not hold an address that an early version stored as a reason: %o", async ({ count, ...old }) => {
    const rewrites = captureRewrites();
    const config = createOldDatabase(old);

    const server = start(config);

    const backup = await expectClean(config, server);
    expect(backup.includes("Webhook delivery failed: HTTP 404")).toBe(true);
    expect(rewrites()).toMatchObject([{ level: "info", event: "database.rewritten", oldReasonsRemoved: count }]);
    // The index of the passages still fits them.
    const { $client: client } = server.db;
    const find = client.prepare(
      `SELECT id FROM knowledge_passages p JOIN knowledge_passages_fts f ON f.rowid = p.rowid
       WHERE knowledge_passages_fts MATCH ?`,
    );
    for (const word of ["parking", "shipping"]) expect(find.all(word)).toEqual([{ id: word }]);
    client.exec("INSERT INTO knowledge_passages_fts(knowledge_passages_fts, rank) VALUES ('integrity-check', 1)");
  });

  it("is preceded by rewriting the database once only", () => {
    const rewrites = captureRewrites();
    const config = createOldDatabase();

    expect(start(config).rewrites).toBe(1);
    expect(start(config).rewrites).toBe(0);
    expect(rewrites()).toHaveLength(1);
  });

  it("is not preceded by rewriting a database that this start has made", () => {
    const rewrites = captureRewrites();
    const config = testConfig();

    const first = start(config);

    expect(first.rewrites).toBe(0);
    expect(readSetting(first.db, MARKER)).toBeDefined();
    expect(start(config).rewrites).toBe(0);
    expect(rewrites()).toEqual([]);
  });

  const failWith = (code: string) => Object.assign(new Error(`Failed at ${SECRET}`), { code });

  it.each([
    [
      "SQLITE_FULL",
      "the disk is full",
      (db: Database) => {
        const exec = db.$client.exec.bind(db.$client);
        vi.spyOn(db.$client, "exec").mockImplementation((sql) => {
          if (sql === "VACUUM") throw failWith("SQLITE_FULL");
          return exec(sql);
        });
      },
    ],
    [
      "SQLITE_BUSY",
      "another program reads the log",
      (db: Database) => {
        const pragma = db.$client.pragma.bind(db.$client);
        vi.spyOn(db.$client, "pragma").mockImplementation((source, options) =>
          source.startsWith("wal_checkpoint") ? [{ busy: 1 }] : pragma(source, options),
        );
      },
    ],
  ])("is clean after the next start if the database cannot be rewritten: %s, %s", async (code, _, breakRewrite) => {
    const rewrites = captureRewrites();
    const config = createOldDatabase({ isOnLeads: true });

    const failed = start(config, breakRewrite);

    // Janua works all the same.
    expect((await failed.app.request("/health")).status).toBe(200);
    expect(rewrites()).toMatchObject([
      { level: "error", event: "database.rewrite_failed", code, oldReasonsRemoved: 20 },
    ]);
    expect(readSetting(failed.db, MARKER)).toBeUndefined();
    failed.db.$client.close();

    await expectClean(config, start(config));
    expect(rewrites()).toMatchObject([{ code }, { event: "database.rewritten", oldReasonsRemoved: 0 }]);
  });
});

describe("a second request for a backup", () => {
  it("gets a 409 while the first one is made", async () => {
    const { app } = createServer();

    const responses = await Promise.all([app.request(PATH, init), app.request(PATH, init)]);

    expect(responses.map(({ status }) => status)).toEqual([200, 409]);
    await responses[0].arrayBuffer();
    expect(await responses[1].json()).toEqual({
      error: {
        code: "CONFLICT",
        message:
          "Another backup is being made or downloaded. Try again when it is done. A download that is paused ends by itself after about 5 minutes.",
      },
    });
  });

  it("gets a 409 while the first one is sent, and a file afterwards", async () => {
    const { app, config } = createServer();
    const first = await app.request(PATH, init);

    expect((await app.request(PATH, init)).status).toBe(409);
    expect(temporaryFiles(config)).toHaveLength(1);

    await first.arrayBuffer();
    await expectBackup(app);
  });
});

describe("the temporary file of a backup", () => {
  it("is removed when the client goes away in the middle of the download", async () => {
    const { app, config } = createServer();
    const port = await listen(app);
    const request = http.get({ port, host: "127.0.0.1", path: PATH, headers: adminHeaders() });
    const response = await new Promise<IncomingMessage>((resolve) => request.once("response", resolve));
    expect(response.headers["content-length"]).toMatch(/^\d{7,}$/);
    expect(temporaryFiles(config)).toHaveLength(1);

    request.destroy();

    await vi.waitFor(() => expect(temporaryFiles(config)).toEqual([]));
    await expectBackup(app);
  });

  it("is removed when the client goes away while the backup is made, which ends the copy", async () => {
    const { app, db, config } = createServer();
    const log = captureLog();
    const port = await listen(app);
    // The copy never ends by itself.
    watchCopy(db, (progress) => {
      if (!isHalfway(progress)) return;
      request.destroy();
      return HOLD;
    });
    const request = http.get({ port, host: "127.0.0.1", path: PATH, headers: adminHeaders() });
    request.on("error", () => {});
    await new Promise((resolve) => request.once("close", resolve));

    await vi.waitFor(() => expect(temporaryFiles(config)).toEqual([]));
    vi.mocked(db.$client.backup).mockRestore();
    await expectBackup(app);
    expect(log).toEqual([]);
  });

  it("is removed when the copy fails, which the log says without a path", async () => {
    const { app, db, config } = createServer();
    const log = captureLog();
    let filesHalfway: string[] = [];
    watchCopy(db, (progress) => {
      if (!isHalfway(progress)) return;
      filesHalfway = temporaryFiles(config);
      throw new SqliteDatabase.SqliteError(`database or disk is full: ${config.dataDir}`, "SQLITE_FULL");
    });

    const response = await app.request(PATH, init);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: "SERVER_ERROR",
        message: "The backup could not be made. Check that the server's disk has enough free space, then try again.",
      },
    });
    expect(filesHalfway).toHaveLength(1);
    expect(temporaryFiles(config)).toEqual([]);
    expect(log.map((line) => JSON.parse(line))).toEqual([
      { ts: expect.any(String), level: "error", event: "backup.failed", errorType: "SqliteError", code: "SQLITE_FULL" },
    ]);

    vi.mocked(db.$client.backup).mockRestore();
    await expectBackup(app);
  });

  it("is removed at startup when the last run left it, and nothing else is", async () => {
    const config = testConfig();
    const { dataDir } = config;
    const elsewhere = testConfig().dataDir;
    const downloadName = "janua-backup-20260304-050607.db";
    for (const folder of [join(dataDir, "tmp"), elsewhere]) mkdirSync(folder, { recursive: true });
    for (const name of ["unfinished-backup-a1B2c3", "unfinished-backup-of-mine", "janua-backup-a1B2c3"]) {
      mkdirSync(join(dataDir, name));
      writeFileSync(join(dataDir, name, "janua.db"), "a copy");
    }
    // What a merchant can have put there: downloads, a file with the name of a temporary folder, and a link.
    writeFileSync(join(dataDir, downloadName), "a backup");
    writeFileSync(join(dataDir, "tmp", downloadName), "a backup");
    writeFileSync(join(dataDir, "unfinished-backup-d4E5f6"), "a file");
    writeFileSync(join(elsewhere, "janua.db"), "another database");
    symlinkSync(elsewhere, join(dataDir, "unfinished-backup-g7H8i9"));

    createTestApp({ config });

    expect(readdirSync(join(dataDir, "tmp"))).toEqual([downloadName]);
    expect(temporaryFiles(config).sort()).toEqual([
      downloadName,
      "janua-backup-a1B2c3",
      "tmp",
      "unfinished-backup-d4E5f6",
      "unfinished-backup-g7H8i9",
      "unfinished-backup-of-mine",
    ]);
    expect(readFileSync(join(elsewhere, "janua.db"), "utf8")).toBe("another database");
  });
});

describe("a download that the client does not read", () => {
  const MINUTE_MS = 60_000;

  function useFakeTimers() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
  }

  /** Until the server has the next piece ready. `vi.waitFor` would set a timer of its own. */
  async function serverWaitsForClient() {
    do await nextTurn();
    while (vi.getTimerCount() === 0);
  }

  it("ends after 5 minutes, and the next backup can be made", async () => {
    const { app, config } = createServer();
    const log = captureLog();
    useFakeTimers();
    const reader = (await app.request(PATH, init)).body!.getReader();
    await reader.read();
    await serverWaitsForClient();

    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS - 1);
    expect((await app.request(PATH, init)).status).toBe(409);
    expect(temporaryFiles(config)).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(temporaryFiles(config)).toEqual([]));
    await expect(reader.read()).rejects.toThrow("stopped reading");
    expect(log.map((line) => JSON.parse(line))).toEqual([
      { ts: expect.any(String), level: "error", event: "backup.download_stalled", errorType: "Error" },
    ]);
    await expectBackup(app);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("has its connection closed, so that the browser sees a failed download", async () => {
    const { app, config } = createServer();
    captureLog();
    const port = await listen(app);
    useFakeTimers();
    const request = http.get({ port, host: "127.0.0.1", path: PATH, headers: adminHeaders() });
    const response = await new Promise<IncomingMessage>((resolve) => request.once("response", resolve));
    const failure = new Promise((resolve) => response.once("error", resolve));
    await serverWaitsForClient();

    // Each round lets the server fill what the network still takes, then nothing moves any more.
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
      expect(temporaryFiles(config)).toEqual([]);
    });
    response.resume();

    expect(await failure).toMatchObject({ code: "ECONNRESET" });
  });

  it("goes on for as long as it takes when the client reads slowly", async () => {
    const { app } = createServer();
    useFakeTimers();
    const response = await app.request(PATH, init);
    const pieces: Uint8Array[] = [];
    for await (const piece of response.body!) {
      pieces.push(piece);
      await vi.advanceTimersByTimeAsync(4 * MINUTE_MS);
    }

    expect(pieces.length).toBeGreaterThan(10);
    expect(Buffer.concat(pieces).length).toBe(Number(response.headers.get("content-length")));
  });
});
