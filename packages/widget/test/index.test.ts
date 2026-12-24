import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeElement = Record<string, unknown> & {
  querySelector: (selector: string) => FakeElement | null;
  dispatchEvent: (event: Event) => boolean;
};

/** Every element the widget has created, in that order. */
const created: FakeElement[] = [];

/** Stands in for any element: enough for the widget to start without a browser. Only its events are real. */
function fakeElement(): FakeElement {
  const children = new Map<string, FakeElement>();
  const events = new EventTarget();
  return {
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    classList: { toggle: vi.fn(), contains: () => false },
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    setAttribute: vi.fn(),
    append: vi.fn(),
    appendChild: vi.fn(),
    replaceChildren: vi.fn(),
    remove: vi.fn(),
    querySelector: (selector: string) => {
      // As in a new panel, which has no message of the visitor and no form yet.
      if (/message--user|questions|lead-form/.test(selector)) return null;
      if (!children.has(selector)) children.set(selector, fakeElement());
      return children.get(selector)!;
    },
  };
}

const addWindowListener = vi.fn();
const addDocumentListener = vi.fn();
const postToParent = vi.fn();
const fetchStub = vi.fn();
const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };

async function startWidget(dataset: Record<string, string>): Promise<void> {
  vi.stubGlobal("document", {
    readyState: "complete",
    currentScript: { dataset, src: "https://janua.example/api/widget.js" },
    createElement: () => {
      const element = fakeElement();
      created.push(element);
      return element;
    },
    getElementById: () => null,
    addEventListener: addDocumentListener,
    body: fakeElement(),
    head: fakeElement(),
  });
  vi.stubGlobal("window", {
    addEventListener: addWindowListener,
    setTimeout,
    parent: { postMessage: postToParent },
    location: { origin: "https://janua.example" },
  });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("fetch", fetchStub);
  await import("../src/index.js");
}

describe("widget start", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    created.length = 0;
    fetchStub.mockResolvedValue({ ok: false });
  });
  afterEach(() => vi.unstubAllGlobals());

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

  it("sends a suggested question once, however often it is clicked", async () => {
    fetchStub.mockImplementation((url: string) => {
      if (url.includes("/api/widget-config")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ suggestedQuestions: ["Prices?"] }) });
      }
      // The answer to the question never comes.
      return url.endsWith("/api/chat") ? new Promise(() => undefined) : Promise.resolve({ ok: false });
    });
    await startWidget({ token: "site-token" });
    const findQuestion = () => created.find(({ textContent }) => textContent === "Prices?");
    await vi.waitFor(() => expect(findQuestion()).toBeDefined());
    const question = findQuestion()!;

    question.dispatchEvent(new Event("click"));
    question.dispatchEvent(new Event("click"));

    expect(fetchStub.mock.calls.filter(([url]) => url.endsWith("/api/chat"))).toHaveLength(1);
  });

  it("starts a preview over when new settings arrive, also what was typed", async () => {
    await startWidget({ preview: "" });
    const input = created[1]!.querySelector(".janua-widget__input")!;
    input.value = "Half a quest";

    const [, handleMessage] = addWindowListener.mock.calls[0]!;
    handleMessage({ origin: "https://janua.example", source: window.parent, data: { type: "janua-preview" } });

    expect(input.value).toBe("");
  });
});
