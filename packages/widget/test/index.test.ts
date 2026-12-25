import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WIDGET_CONFIG } from "../src/widget-settings.js";
import { created, FakeElement } from "./fake-dom.js";

const HTML = "<img src=x onerror=alert(1)>";
const GENERAL_LEAD_ERROR = "We could not send your details. Please try again.";

const addWindowListener = vi.fn();
const addDocumentListener = vi.fn();
const postToParent = vi.fn();
const fetchStub = vi.fn();
const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };

async function startWidget(dataset: Record<string, string>): Promise<void> {
  const body = new FakeElement();
  vi.stubGlobal("document", {
    readyState: "complete",
    currentScript: { dataset, src: "https://janua.example/api/widget.js" },
    createElement: () => {
      const element = new FakeElement();
      created.push(element);
      return element;
    },
    getElementById: () => null,
    addEventListener: addDocumentListener,
    activeElement: body,
    body,
    head: new FakeElement(),
  });
  vi.stubGlobal("window", {
    addEventListener: addWindowListener,
    setTimeout,
    clearTimeout,
    parent: { postMessage: postToParent },
    location: { origin: "https://janua.example" },
  });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("fetch", fetchStub);
  await import("../src/index.js");
}

/** Answers by path. A path that is left out fails, as every path does without this. */
function serve(answers: Record<string, () => Response | Promise<Response>>): void {
  fetchStub.mockImplementation((url: string) => {
    const answer = answers[new URL(url).pathname];
    return Promise.resolve(answer ? answer() : new Response(null, { status: 500 }));
  });
}

/** Starts the widget on a website with these settings, and waits for the greeting, which comes last. */
async function startWithConfig(
  config: Record<string, unknown>,
  { dataset = {}, answers = {} }: { dataset?: Record<string, string>; answers?: Parameters<typeof serve>[0] } = {},
): Promise<void> {
  serve({ "/api/widget-config": () => Response.json(config), ...answers });
  await startWidget({ token: "site-token", ...dataset });
  await vi.waitFor(() => expect(bubbles("assistant")).toHaveLength(1));
}

function chatAnswer(...events: [event: string, data: unknown][]): () => Response {
  return () => new Response(events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(""));
}

const requestsTo = (path: string) => fetchStub.mock.calls.filter(([url]) => new URL(url).pathname === path);
const root = () => created.find(({ classList }) => classList.contains("janua-widget"))!;
const find = (name: string) => root().querySelector(`.janua-widget__${name}`);
const bubbles = (role: "user" | "assistant") =>
  root()
    .descendants()
    .filter(({ classList }) => classList.contains(`janua-widget__message--${role}`))
    .map(({ textContent }) => textContent);

function typeMessage(text: string): void {
  find("input")!.value = text;
  find("composer")!.dispatchEvent(new Event("submit"));
}

function sendPreview(message: Record<string, unknown>): void {
  const [, handleMessage] = addWindowListener.mock.calls[0]!;
  handleMessage({
    origin: "https://janua.example",
    source: window.parent,
    data: { type: "janua-preview", ...message },
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  created.length = 0;
  serve({});
});
afterEach(() => vi.unstubAllGlobals());

describe("widget start", () => {
  it("listens to no messages on a website", async () => {
    await startWidget({ token: "site-token" });
    // The second request follows the first, which failed.
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(2));

    expect(addWindowListener).not.toHaveBeenCalled();
    expect(addDocumentListener).not.toHaveBeenCalled();
    expect(postToParent).not.toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalled();
  });

  it("asks its own origin's parent for settings in a preview, without the network or the storage", async () => {
    await startWidget({ preview: "" });
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(addWindowListener.mock.calls.map(([type]) => type)).toEqual(["message"]);
    expect(postToParent.mock.calls).toEqual([[{ type: "janua-preview-ready" }, "https://janua.example"]]);
    expect(addDocumentListener).not.toHaveBeenCalled();
    expect(fetchStub).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});

describe("widget settings", () => {
  it.each([
    ["a light colour", "#FFE08A", "#FFE08A", "#151D2E"],
    ["a dark colour", "#0B3D2E", "#0B3D2E", "#FFFFFF"],
    // Null leaves the colours to the style sheet.
    ["the default colour", DEFAULT_WIDGET_CONFIG.color, null, null],
  ])("sets %s and the colour of the text on it", async (_, color, expected, expectedOn) => {
    await startWithConfig({ color });

    expect(root().style.setProperty.mock.calls).toEqual([
      ["--janua-color", expected],
      ["--janua-on-color", expectedOn],
    ]);
  });

  it("shows the Janua line unless the settings or the script tag turn it off", async () => {
    await startWithConfig({ showBranding: true });
    expect(find("branding")!.hidden).toBe(false);
  });

  it("hides the Janua line when the settings turn it off", async () => {
    await startWithConfig({ showBranding: false });
    expect(find("branding")!.hidden).toBe(true);
  });

  it("hides the Janua line when the script tag turns it off, whatever the settings say", async () => {
    await startWithConfig({ showBranding: true }, { dataset: { branding: "off" } });
    expect(find("branding")).toBeNull();
  });

  it.each([
    ["links the pages of an answer", true, {}, true],
    ["links no pages when the settings turn them off", false, {}, false],
    ["links no pages when the script tag turns them off", true, { sources: "off" }, false],
  ])("%s", async (_, showSources, dataset, isLinked) => {
    const answer = chatAnswer(
      ["token", { content: "From $20." }],
      ["sources", { sources: [{ type: "page", url: "https://shop.example/prices", title: "Prices" }] }],
      ["token", { content: " Anything else?" }],
      ["done", {}],
    );
    await startWithConfig({ showSources }, { dataset, answers: { "/api/chat": answer } });

    typeMessage("What does it cost?");
    await vi.waitFor(() => expect(bubbles("assistant")).toContain("From $20. Anything else?"));

    expect(find("sources")?.children.map(({ textContent }) => textContent)).toEqual(isLinked ? ["Prices"] : undefined);
  });
});

describe("chat", () => {
  // The answer to the question never comes.
  const answers = { "/api/chat": () => new Promise<Response>(() => undefined) };

  it("sends a suggested question once, however often it is clicked", async () => {
    await startWithConfig({ suggestedQuestions: ["Prices?"] }, { answers });
    const [question] = find("questions")!.children;

    question!.dispatchEvent(new Event("click"));
    question!.dispatchEvent(new Event("click"));

    expect(requestsTo("/api/chat")).toHaveLength(1);
  });

  it.each([
    ["clicked", () => find("questions")!.children[0]!.dispatchEvent(new Event("click")), "Prices?"],
    ["typed", () => typeMessage("Hello"), "Hello"],
  ])("removes the suggested questions after a first message that was %s", async (_, send, message) => {
    await startWithConfig({ suggestedQuestions: ["Prices?", "Hours?"] }, { answers });
    expect(find("questions")!.children).toHaveLength(2);

    send();

    expect(bubbles("user")).toEqual([message]);
    expect(find("questions")).toBeNull();
  });

  describe("when the assistant fails", () => {
    const UNAVAILABLE = expect.stringMatching(/not able to answer that right now/);
    /** The five seconds between two attempts pass at once. */
    const skipWaits = () =>
      vi.stubGlobal("window", {
        ...window,
        setTimeout: (run: () => void, ms: number) => setTimeout(run, ms === 5_000 ? 0 : ms),
      });
    const sources: [string, unknown] = [
      "sources",
      { sources: [{ type: "page", url: "https://shop.example/prices", title: "Prices" }] },
    ];
    const failed: [string, unknown] = ["error", { message: "The AI service is unavailable." }];

    it("does not ask again once text of the answer has arrived, because each attempt is paid for", async () => {
      await startWithConfig(
        { greeting: "Hi" },
        { answers: { "/api/chat": chatAnswer(["token", { content: "We sell" }], failed) } },
      );
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(find("lead-form")).not.toBeNull());

      expect(requestsTo("/api/chat")).toHaveLength(1);
      expect(bubbles("assistant")).toEqual(["Hi", UNAVAILABLE]);
      expect(find("input")!.disabled).toBe(false);
    });

    it("takes the links away with the answer that broke off", async () => {
      const answer = chatAnswer(["token", { content: "From $20." }], sources, failed);
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": answer } });

      typeMessage("What does it cost?");
      await vi.waitFor(() => expect(bubbles("assistant")).toEqual(["Hi", UNAVAILABLE]));

      expect(find("sources")).toBeNull();
    });

    it("asks again when the answer stops without an end, as when the connection is cut", async () => {
      const chatAnswers = [
        chatAnswer(["token", { content: "We sell" }], sources),
        chatAnswer(["token", { content: "We sell tea" }], ["done", {}]),
      ];
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": () => chatAnswers.shift()!() } });
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(bubbles("assistant")).toEqual(["Hi", "We sell tea"]));

      expect(requestsTo("/api/chat")).toHaveLength(2);
      expect(find("sources")).toBeNull();
    });

    it("keeps a complete answer when the connection breaks after its end", async () => {
      const answer = chatAnswer(["token", { content: "We sell tea" }], sources, ["done", {}]);
      const thenBreaks = () => {
        const reader = answer().body!.getReader();
        return new Response(
          new ReadableStream({
            async pull(controller) {
              const { done, value } = await reader.read();
              if (done) controller.error(new TypeError("network error"));
              else controller.enqueue(value);
            },
          }),
        );
      };
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": thenBreaks } });
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(find("input")!.disabled).toBe(false));

      expect(requestsTo("/api/chat")).toHaveLength(1);
      expect(bubbles("assistant")).toEqual(["Hi", "We sell tea"]);
      expect(find("sources")).not.toBeNull();
      expect(find("lead-form")).toBeNull();
    });

    it("reads nothing after the end of an answer", async () => {
      const answer = chatAnswer(["token", { content: "We sell tea" }], ["done", {}], failed);
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": answer } });

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(find("input")!.disabled).toBe(false));

      expect(bubbles("assistant")).toEqual(["Hi", "We sell tea"]);
    });

    it("never leaves half an answer when every attempt stops without an end", async () => {
      const answer = chatAnswer(["token", { content: "We sell" }]);
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": answer } });
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(find("lead-form")).not.toBeNull());

      expect(requestsTo("/api/chat")).toHaveLength(4);
      expect(bubbles("assistant")).toEqual(["Hi", UNAVAILABLE]);
    });

    it("asks again when it failed before any text, and shows the answer", async () => {
      const chatAnswers = [chatAnswer(failed), chatAnswer(["token", { content: "We sell tea" }], ["done", {}])];
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": () => chatAnswers.shift()!() } });
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(bubbles("assistant")).toEqual(["Hi", "We sell tea"]));

      expect(requestsTo("/api/chat")).toHaveLength(2);
      expect(find("lead-form")).toBeNull();
    });

    it("gives up after three more attempts without any text", async () => {
      await startWithConfig({ greeting: "Hi" }, { answers: { "/api/chat": chatAnswer(failed) } });
      skipWaits();

      typeMessage("What do you sell?");
      await vi.waitFor(() => expect(find("lead-form")).not.toBeNull());

      expect(requestsTo("/api/chat")).toHaveLength(4);
      expect(bubbles("assistant")).toEqual(["Hi", UNAVAILABLE]);
    });
  });

  it("shows every text as text, never as HTML", async () => {
    await startWithConfig(
      { greeting: `Hi ${HTML}`, suggestedQuestions: [`Ask ${HTML}`], siteName: `Shop ${HTML}` },
      { answers: { "/api/chat": chatAnswer(["token", { content: `Answer ${HTML}` }], ["done", {}]) } },
    );
    expect(find("questions")!.children[0]!.textContent).toBe(`Ask ${HTML}`);
    expect(find("title")!.textContent).toBe(`Shop ${HTML}`);

    typeMessage(`Question ${HTML}`);
    await vi.waitFor(() => expect(bubbles("assistant")).toEqual([`Hi ${HTML}`, `Answer ${HTML}`]));

    expect(bubbles("user")).toEqual([`Question ${HTML}`]);
    expect([root(), ...root().descendants()].filter(({ innerHTML }) => innerHTML.includes("<img"))).toEqual([]);
  });
});

describe("preview", () => {
  it("starts over when new settings arrive, also what was typed", async () => {
    await startWidget({ preview: "" });
    find("input")!.value = "Half a quest";

    sendPreview({});

    expect(find("input")!.value).toBe("");
  });

  it("answers a message with a fixed reply, without the network", async () => {
    await startWidget({ preview: "" });

    typeMessage("Hello");

    expect(bubbles("user")).toEqual(["Hello"]);
    expect(bubbles("assistant").at(-1)).toBe("This is a preview. Visitors get real answers on your website.");
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("draws the lead form only when it is asked for", async () => {
    await startWidget({ preview: "" });
    sendPreview({ view: "chat" });
    expect(find("lead-form")).toBeNull();

    sendPreview({ view: "lead-form" });
    expect(leadInputs().map(({ name }) => name)).toEqual(["name", "phone", "email"]);
  });

  it("does not send the lead form", async () => {
    await startWidget({ preview: "" });
    sendPreview({ view: "lead-form" });

    submitLead();

    expect(bubbles("assistant").at(-1)).toBe("This is a preview. The form was not sent.");
    expect(leadSubmit().disabled).toBe(true);
    expect(leadError()).toBe("");
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

const leadInputs = () => find("lead-form")!.descendants().filter(({ name }) => name !== undefined);
const leadInput = (key: string) => leadInputs().find(({ name }) => name === key)!;
const leadSubmit = () => find("lead-form")!.children.find(({ type }) => type === "submit")!;
const leadError = () => find("lead-error")!.textContent;
const submitLead = () => find("lead-form")!.dispatchEvent(new Event("submit"));

describe("lead form", () => {
  const field = { enabled: true, required: false, label: "", placeholder: "" };
  const refusal = (message: string) => () =>
    Response.json({ error: { code: "REQUEST_INVALID", message } }, { status: 400 });

  /** Starts a chat that has come to the lead form, and fills it in. */
  async function openLeadForm(answers: Parameters<typeof serve>[0]): Promise<void> {
    const answer = chatAnswer(["token", { content: "Sure." }], ["lead", {}], ["done", {}]);
    await startWithConfig({}, { answers: { "/api/chat": answer, ...answers } });
    typeMessage("Call me");
    await vi.waitFor(() => expect(find("lead-form")).not.toBeNull());
    leadInput("name").value = " Ada ";
    leadInput("phone").value = "555";
    leadInput("email").value = "ada@example.com";
  }

  it("appears at once when the limit of answers per day is reached", async () => {
    const content = "I'm not able to answer that right now. Please leave your contact details and we'll follow up.";
    await startWithConfig(
      {},
      {
        answers: {
          "/api/chat": chatAnswer(
            ["token", { content }],
            ["sources", { sources: [] }],
            ["lead", { shouldCapture: true, reason: "answer_limit" }],
            ["done", { ok: true }],
          ),
        },
      },
    );

    typeMessage("What do you sell?");
    await vi.waitFor(() => expect(find("input")!.disabled).toBe(false));

    expect(find("lead-form")).not.toBeNull();
    expect(bubbles("assistant").at(-1)).toBe(content);
    expect(requestsTo("/api/chat")).toHaveLength(1);
  });

  it("sends the trimmed values, and gives way to a confirmation", async () => {
    let answer!: (response: Response) => void;
    await openLeadForm({ "/api/lead": () => new Promise<Response>((resolve) => (answer = resolve)) });

    submitLead();
    expect(find("lead-form")).not.toBeNull();
    expect(leadSubmit().disabled).toBe(true);
    expect(JSON.parse(requestsTo("/api/lead")[0]![1].body)).toMatchObject({
      name: "Ada",
      phone: "555",
      email: "ada@example.com",
      message: "Call me",
      siteToken: "site-token",
    });

    answer(Response.json({ success: true }, { status: 201 }));
    await vi.waitFor(() => expect(find("lead-form")).toBeNull());
    expect(bubbles("user").at(-1)).toBe("I just submitted the form.");
    expect(bubbles("assistant").at(-1)).toBe("We received your form and will contact you soon.");
    expect(storage.setItem).toHaveBeenCalledWith("janua:site-token:leadSubmitted", "true");
  });

  it("asks for a required field that holds only spaces, and sends nothing", async () => {
    await openLeadForm({});
    leadInput("name").value = "   ";

    submitLead();

    expect(leadError()).toBe("Name is required");
    expect(find("lead-error")!.setAttribute).toHaveBeenCalledWith("role", "alert");
    expect(document.activeElement).toBe(leadInput("name"));
    expect(leadSubmit().disabled).toBe(false);
    expect(requestsTo("/api/lead")).toHaveLength(0);
  });

  it("keeps the form and says why the server refused it, as text", async () => {
    await openLeadForm({ "/api/lead": refusal(`Phone ${HTML}`) });
    const form = find("lead-form");

    submitLead();
    await vi.waitFor(() => expect(leadError()).toBe(`Phone ${HTML}`));
    await vi.waitFor(() => expect(leadSubmit().disabled).toBe(false));

    expect(find("lead-error")!.innerHTML).toBe("");
    // The same fields: what the visitor sees is not drawn again.
    expect(find("lead-form")).toBe(form);
    expect(leadInput("name").value).toBe(" Ada ");
    expect(requestsTo("/api/widget-config")).toHaveLength(2);
  });

  it("draws the form again when the merchant has changed its fields, with what was typed", async () => {
    await openLeadForm({ "/api/lead": refusal("Company is required") });
    serve({
      "/api/lead": refusal("Company is required"),
      "/api/widget-config": () =>
        Response.json({ leadForm: { phone: { ...field, enabled: false }, company: { ...field, required: true } } }),
    });

    submitLead();
    await vi.waitFor(() => expect(leadInputs().map(({ name }) => name)).toEqual(["name", "email", "company"]));

    expect(leadInputs().map(({ value }) => value)).toEqual([" Ada ", "ada@example.com", ""]);
    expect(leadInput("company").required).toBe(true);
    expect(leadError()).toBe("Company is required");
    expect(leadSubmit().disabled).toBe(false);

    leadInput("company").value = "Engines";
    serve({ "/api/lead": () => Response.json({ success: true }, { status: 201 }) });
    submitLead();
    await vi.waitFor(() => expect(find("lead-form")).toBeNull());
    const [, { body }] = requestsTo("/api/lead").at(-1)!;
    expect(JSON.parse(body)).toMatchObject({ name: "Ada", company: "Engines", message: "Call me" });
  });

  it("keeps the refused form when the settings cannot be loaded", async () => {
    await openLeadForm({});
    serve({ "/api/lead": refusal("Phone is required"), "/api/widget-config": () => Promise.reject(new TypeError()) });

    submitLead();
    await vi.waitFor(() => expect(leadSubmit().disabled).toBe(false));

    expect(leadError()).toBe("Phone is required");
    expect(leadInput("phone").value).toBe("555");
  });

  it.each([
    ["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["there were too many requests", () => new Response("{}", { status: 429 })],
    ["the server fails", () => new Response("Bad gateway", { status: 502 })],
  ])("keeps the form for another try when %s", async (_, answer) => {
    await openLeadForm({ "/api/lead": answer });

    submitLead();
    await vi.waitFor(() => expect(leadError()).toBe(GENERAL_LEAD_ERROR));

    await vi.waitFor(() => expect(leadSubmit().disabled).toBe(false));
    expect(leadInput("name").value).toBe(" Ada ");
    expect(requestsTo("/api/widget-config")).toHaveLength(1);

    serve({ "/api/lead": () => Response.json({ success: true }, { status: 201 }) });
    submitLead();
    expect(leadError()).toBe("");
    await vi.waitFor(() => expect(find("lead-form")).toBeNull());
  });

  it("is not replaced by an empty form when a later answer asks for the form again", async () => {
    await openLeadForm({ "/api/lead": () => new Response("Bad gateway", { status: 502 }) });
    submitLead();
    await vi.waitFor(() => expect(leadError()).toBe(GENERAL_LEAD_ERROR));

    typeMessage("Are you there?");
    await vi.waitFor(() => expect(find("input")!.disabled).toBe(false));

    expect(leadInput("phone").value).toBe("555");
    expect(leadError()).toBe(GENERAL_LEAD_ERROR);
  });

  it("is not replaced by a new form while it is being sent", async () => {
    let answer!: (response: Response) => void;
    await openLeadForm({ "/api/lead": () => new Promise<Response>((resolve) => (answer = resolve)) });
    submitLead();

    typeMessage("Are you there?");
    await vi.waitFor(() => expect(find("input")!.disabled).toBe(false));
    expect(leadInput("phone").value).toBe("555");

    answer(Response.json({ success: true }, { status: 201 }));
    await vi.waitFor(() => expect(find("lead-form")).toBeNull());
  });
});
