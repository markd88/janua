import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ASSISTANT_SETTINGS, type AssistantSettings } from "../src/chat/assistant-settings-types.js";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { ChatChunk, Message } from "../src/clients/llm/llm-types.js";
import { openDatabase } from "../src/db/database.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const PATH = "/api/admin/assistant-settings";
const KEY = "assistant.settings";
const DEFAULTS = DEFAULT_ASSISTANT_SETTINGS;

afterEach(() => {
  vi.restoreAllMocks();
});

const read = async (app: Hono) => (await app.request(PATH, { headers: adminHeaders() })).json();
const save = (app: Hono, settings: unknown) =>
  app.request(PATH, { method: "PUT", body: JSON.stringify(settings), headers: adminHeaders() });
const withPrompt = (changes: Partial<AssistantSettings["prompts"]>): AssistantSettings => ({
  ...DEFAULTS,
  prompts: { ...DEFAULTS.prompts, ...changes },
});

/** Finds every message related, and keeps what it was asked. */
class RecordingLlm extends FakeLlmClient {
  readonly prompts: string[] = [];
  override async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    this.prompts.push(messages[0].content);
    yield { content: JSON.stringify({ related: true, confidence: 1, reason: "Test" }), done: true };
  }
}

async function chat(app: Hono, message: string): Promise<string> {
  const response = await app.request("/api/chat", {
    method: "POST",
    body: JSON.stringify({ conversationId: "conv_1", visitorId: "visitor_1", siteToken: "dev-site-token", message }),
    headers: { "Content-Type": "application/json" },
  });
  return response.text();
}

describe("the assistant's settings", () => {
  it("are the defaults until something is saved, and are used from the next message on", async () => {
    const llm = new RecordingLlm();
    const { app } = createTestApp({ llm });
    expect(await read(app)).toMatchObject({ settings: DEFAULTS, defaults: DEFAULTS });
    await chat(app, "Do you have a sauna?");

    const settings = { ...withPrompt({ system: "Concierge of {{business_name}}." }), triggerWords: ["sauna"] };
    const saved = await save(app, settings);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ settings, defaults: DEFAULTS });
    const answer = await chat(app, "Is the sauna open?");

    expect(llm.prompts.filter((prompt) => prompt.includes("Concierge of Janua Spa."))).toHaveLength(1);
    expect(answer).toContain('"reason":"trigger_word"');
  });

  it("store only what differs from the defaults", async () => {
    const { app, db } = createTestApp();

    await save(app, withPrompt({ handoff: "  Ask for a phone number.  " }));

    expect(JSON.parse(createSettingsDao(db).get(KEY)!)).toEqual({ prompts: { handoff: "Ask for a phone number." } });
    await save(app, DEFAULTS);
    expect(JSON.parse(createSettingsDao(db).get(KEY)!)).toEqual({});
  });

  it("limit the answers to 500 a day until the merchant changes it, also to no limit", async () => {
    const { app, db } = createTestApp();
    expect(await read(app)).toMatchObject({
      settings: { dailyAnswerLimit: 500 },
      defaults: { dailyAnswerLimit: 500 },
      answersToday: 0,
    });

    for (const dailyAnswerLimit of [1, 1_000_000, null]) {
      expect((await save(app, { ...DEFAULTS, dailyAnswerLimit })).status).toBe(200);
      expect(JSON.parse(createSettingsDao(db).get(KEY)!)).toEqual({ dailyAnswerLimit });
      expect((await read(app)).settings.dailyAnswerLimit).toBe(dailyAnswerLimit);
    }
  });

  it.each([0, -1, 1.5, 1_000_001, "5"])("refuses the limit %s", async (dailyAnswerLimit) => {
    const { app } = createTestApp();

    const response = await save(app, { ...DEFAULTS, dailyAnswerLimit });

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(/^dailyAnswerLimit: /);
  });

  it("are the same after a restart", async () => {
    const db = openDatabase(":memory:");
    const settings: AssistantSettings = {
      ...withPrompt({ system: "Concierge of {{business_name}}." }),
      triggerWords: ["sauna"],
      dailyAnswerLimit: 50,
    };
    expect((await save(createTestApp({ db }).app, settings)).status).toBe(200);

    expect((await read(createTestApp({ db }).app)).settings).toEqual(settings);
  });

  it("may have no trigger word", async () => {
    const { app } = createTestApp();

    expect((await save(app, { ...DEFAULTS, triggerWords: [] })).status).toBe(200);
    expect((await read(app)).settings.triggerWords).toEqual([]);
  });

  it.each<[string, Partial<AssistantSettings["prompts"]>, string]>([
    [
      "lacks the knowledge",
      { knowledgeInjection: "Use the approved context." },
      "prompts.knowledgeInjection: Keep {{knowledge_context}} in this prompt",
    ],
    [
      "has an unknown placeholder",
      { system: "Work for {{busines_name}}." },
      "prompts.system: Unknown placeholder {{busines_name}}",
    ],
    [
      "has a placeholder that is no name",
      { system: "Work for {{business-name}}." },
      "prompts.system: Unknown placeholder {{business-name}}",
    ],
    [
      "has a placeholder that is not closed",
      { system: "Hi {{business_name}" },
      "prompts.system: A {{ does not open a placeholder",
    ],
    [
      "has a placeholder that is not closed before one that is",
      { knowledgeInjection: "For {{business_name}, know {{knowledge_context}}" },
      "prompts.knowledgeInjection: A {{ does not open a placeholder",
    ],
    [
      "has a placeholder with one opening brace",
      { system: "Work for {business_name}}." },
      "prompts.system: The }} after business_name closes no placeholder. Write {{business_name}}",
    ],
    [
      "has a placeholder without opening braces",
      { handoff: "Ask {{business_name}} about user_message }}." },
      "prompts.handoff: The }} after user_message closes no placeholder. Write {{user_message}}",
    ],
    [
      "has a placeholder with a space between its opening braces",
      { system: "Work for { {business_name}}." },
      "prompts.system: The }} after business_name closes no placeholder. Write {{business_name}}",
    ],
    ["has another text that is not closed", { system: "Think of {{a}." }, "prompts.system: A {{ does not open"],
    ["is blank", { handoff: "  " }, "prompts.handoff: "],
    ["is too long", { handoff: "a".repeat(4_001) }, "prompts.handoff: "],
  ])("refuses a prompt that %s", async (_case, changes, message) => {
    const { app } = createTestApp();

    const response = await save(app, withPrompt(changes));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatchObject({
      code: "REQUEST_INVALID",
      message: expect.stringContaining(message),
    });
    expect((await read(app)).settings).toEqual(DEFAULTS);
  });

  it.each([
    ["opening braces", "{{".repeat(48_000)],
    ["made-up placeholders", Array.from({ length: 9_000 }, (_, index) => `{{${index}}}`).join("")],
  ])("refuses a prompt of far too many %s by its length alone", async (_case, handoff) => {
    const { app } = createTestApp();

    const response = await save(app, withPrompt({ handoff }));

    expect(response.status).toBe(400);
    const { message } = (await response.json()).error;
    expect(message).toMatch(/^prompts\.handoff: Too big[^;]*$/);
  });

  it("names only the first of many unknown placeholders", async () => {
    const { app } = createTestApp();
    const handoff = Array.from({ length: 400 }, (_, index) => `{{p${index}}}`).join("");

    const { message } = (await (await save(app, withPrompt({ handoff }))).json()).error;

    expect(message.split("; ")).toEqual([
      ...[0, 1, 2, 3, 4].map((index) => `prompts.handoff: Unknown placeholder {{p${index}}}`),
      "prompts.handoff: 395 more placeholders are unknown",
    ]);
  });

  it.each([
    ["single braces", 'Answer {{{business_name}}} like {"tone": "warm"}.', 'Answer {Janua Spa} like {"tone": "warm"}.'],
    [
      "an example in JSON that ends in two braces",
      'Work for {{business_name}}. Think of {"a":{"b":1}}.',
      'Work for Janua Spa. Think of {"a":{"b":1}}.',
    ],
    [
      "a placeholder as the last value of such an example",
      'Think of {"a":{"b":{{business_name}}}} and {"a":{"b":"business_name"}}.',
      'Think of {"a":{"b":Janua Spa}} and {"a":{"b":"business_name"}}.',
    ],
    ["the end of a longer name", 'Think of {"a":{"b":my_business_name}}.', 'Think of {"a":{"b":my_business_name}}.'],
  ])("accepts %s, and the model gets them as they are", async (_case, system, sent) => {
    const llm = new RecordingLlm();
    const { app } = createTestApp({ llm });

    expect((await save(app, withPrompt({ system }))).status).toBe(200);

    await chat(app, "Hello");
    expect(llm.prompts[1]).toContain(sent);
  });

  it("accepts a placeholder with spaces in it", async () => {
    const { app } = createTestApp();

    expect((await save(app, withPrompt({ knowledgeInjection: "Know: {{ knowledge_context }}" }))).status).toBe(200);
  });

  it.each([
    ["51 words", Array.from({ length: 51 }, (_, index) => `word ${index}`), "triggerWords"],
    ["a blank word", [" "], "triggerWords.0"],
    ["a word of 81 characters", ["a".repeat(81)], "triggerWords.0"],
    ["the same word twice", ["Book", " book "], "triggerWords"],
  ])("refuses %s", async (_case, triggerWords, field) => {
    const { app } = createTestApp();

    const response = await save(app, { ...DEFAULTS, triggerWords });

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain(`${field}: `);
  });

  it("replace only the broken fields of a stored value, and log it once", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = openDatabase(":memory:");
    const prompts = { system: "Hi from {{business_name}}.", knowledgeInjection: "No placeholder" };
    createSettingsDao(db).set(KEY, JSON.stringify({ prompts, triggerWords: "book", dailyAnswerLimit: 0 }));

    const { app } = createTestApp({ db });

    expect((await read(app)).settings).toEqual(withPrompt({ system: "Hi from {{business_name}}." }));
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorLog.mock.calls[0]?.[0]))).toMatchObject({
      event: "assistant_settings.invalid",
      fields: ["prompts.knowledgeInjection", "triggerWords", "dailyAnswerLimit"],
    });
  });

  it.each([
    ["no JSON", "{ not json"],
    ["no object", "[]"],
    ["an object with broken fields", JSON.stringify({ prompts: ["x"], triggerWords: [7] })],
    ["a prompt that lost its knowledge", JSON.stringify({ prompts: { knowledgeInjection: "Nothing" } })],
  ])("do not break a chat when the stored value is %s", async (_case, stored) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = openDatabase(":memory:");
    createSettingsDao(db).set(KEY, stored);
    const llm = new RecordingLlm();
    const { app } = createTestApp({ db, llm });

    const answer = await chat(app, "I want to get a quote");

    expect(answer).toContain('"reason":"trigger_word"');
    expect(answer).toContain("event: done");
    expect(llm.prompts[1]).toContain("You are Janua, an AI front desk for Janua Spa.");
    expect(llm.prompts[1]).toContain("Business Info:");
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('"event":"assistant_settings.invalid"');
  });

  it("stay the same during a turn when they are saved meanwhile", async () => {
    const llm = new RecordingLlm();
    const { app } = createTestApp({ llm, assistantSettings: { triggerWords: ["sauna"] } });
    const settings = { ...withPrompt({ system: "New concierge." }), triggerWords: [] };
    const respond = llm.chat.bind(llm);
    vi.spyOn(llm, "chat").mockImplementationOnce(async function* (messages) {
      await save(app, settings);
      yield* respond(messages);
    });

    const answer = await chat(app, "Is the sauna open?");

    expect((await read(app)).settings).toEqual(settings);
    expect(llm.prompts[1]).not.toContain("New concierge.");
    expect(answer).toContain('"reason":"trigger_word"');
  });

  it("need a session", async () => {
    const { app } = createTestApp();

    expect((await app.request(PATH)).status).toBe(401);
    expect((await app.request(PATH, { method: "PUT", body: JSON.stringify(DEFAULTS) })).status).toBe(401);
  });
});

describe("old prompts and trigger words", () => {
  const WORDS_VARIABLE = "JANUA_INTENT_TRIGGER_WORDS";
  const FILE_WORDS = "agent-config.json: leadCapture.triggerWords";
  const FILE_PROMPTS = "agent-config.json: prompts";
  const oldSettings = {
    webhookUrl: [],
    triggerWords: [{ value: ["massage"], place: WORDS_VARIABLE }],
    prompts: [
      {
        place: FILE_PROMPTS,
        value: {
          "prompt.system": "Old concierge for {{business_name}}.",
          "prompt.knowledge_injection": "Without the placeholder",
          "prompt.anti_hallucination": 'Never answer {"price":{"from":1}}',
          "prompt.lead_capture": "Ask for {{business_name}",
          "prompt.handoff": DEFAULTS.prompts.handoff,
        },
      },
    ],
  };

  /** The logged moves so far, as `place: result`. */
  function spyOnMoves(): () => string[] {
    const warnLog = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return () =>
      warnLog.mock.calls
        .map(([line]) => JSON.parse(String(line)))
        .filter(({ event }) => event === "config.moved_to_admin")
        .map(({ setting, result }) => `${setting}: ${result}`);
  }

  it("copies old prompts and trigger words once", async () => {
    const moves = spyOnMoves();
    const db = openDatabase(":memory:");
    const { app } = createTestApp({ db, config: { oldSettings } });

    // Those that break a rule are left out. The one that equals the default is not stored.
    expect(JSON.parse(createSettingsDao(db).get(KEY)!)).toEqual({
      prompts: {
        system: "Old concierge for {{business_name}}.",
        antiHallucination: 'Never answer {"price":{"from":1}}',
      },
      triggerWords: ["massage"],
    });

    await save(app, DEFAULTS);
    const restarted = createTestApp({ db, config: { oldSettings } }).app;
    expect((await read(restarted)).settings).toEqual(DEFAULTS);

    expect(moves().sort()).toEqual([
      "JANUA_INTENT_TRIGGER_WORDS: copied",
      "JANUA_INTENT_TRIGGER_WORDS: ignored",
      "agent-config.json: prompts.prompt.knowledge_injection: invalid",
      "agent-config.json: prompts.prompt.lead_capture: invalid",
      "agent-config.json: prompts: copied",
      "agent-config.json: prompts: ignored",
    ]);
    expect(String(vi.mocked(console.warn).mock.calls)).not.toMatch(/Old concierge|Without the placeholder|massage/);
  });

  it.each([
    ["the file's are copied", ["sauna"], "copied", ["sauna"]],
    ["an empty list counts as one", [], "copied", []],
    ["none are copied when the file's cannot be used", ["Book", "book"], "invalid", DEFAULTS.triggerWords],
  ])("are logged for each old place of the words at every start: %s", async (_case, value, result, expected) => {
    const moves = spyOnMoves();
    const triggerWords = [
      { value, place: FILE_WORDS },
      { value: ["massage"], place: WORDS_VARIABLE },
    ];
    const db = openDatabase(":memory:");

    for (let start = 0; start < 2; start++) {
      const { app } = createTestApp({ db, config: { oldSettings: { webhookUrl: [], triggerWords, prompts: [] } } });
      expect((await read(app)).settings.triggerWords).toEqual(expected);
    }

    expect(moves()).toEqual([
      `${FILE_WORDS}: ${result}`,
      `${WORDS_VARIABLE}: ignored`,
      `${FILE_WORDS}: ignored`,
      `${WORDS_VARIABLE}: ignored`,
    ]);
  });

  it("do not keep the server from starting when no prompt can be used", async () => {
    const moves = spyOnMoves();
    const prompts = [{ place: FILE_PROMPTS, value: { "prompt.system": "Work for {{busines_name}}." } }];

    const { app } = createTestApp({ config: { oldSettings: { webhookUrl: [], triggerWords: [], prompts } } });

    expect((await read(app)).settings).toEqual(DEFAULTS);
    expect(moves()).toEqual([`${FILE_PROMPTS}.prompt.system: invalid`, `${FILE_PROMPTS}: invalid`]);
  });

  it("are not copied when they are added after the first start", async () => {
    const moves = spyOnMoves();
    const db = openDatabase(":memory:");
    createTestApp({ db });

    const { app } = createTestApp({ db, env: { [WORDS_VARIABLE]: "massage" } });

    expect((await read(app)).settings).toEqual(DEFAULTS);
    expect(moves()).toEqual([`${WORDS_VARIABLE}: ignored`]);
  });
});
