import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { createFakeServer, makeWidgetSettings } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const embedCode = `<script\n  src="https://chat.example/widget.js"\n  data-token="token-42"\n  defer\n></script>`;

describe("the install code", () => {
  it("shows the steps and the code from the server", async () => {
    createFakeServer({ embedCode });
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("heading", { name: "Install widget" })).toBeVisible();
    // The navigation is a list too; the steps are the one in the page itself.
    const steps = within(screen.getByRole("main")).getByRole("list");
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Copy the install code.",
      "Paste it onto your website before the closing body tag.",
      "Publish your website changes.",
      "Open your website and test the chat widget.",
    ]);
    // textContent rather than toHaveTextContent, which ignores line breaks.
    await waitFor(() => expect(screen.getByRole("main").textContent).toContain(embedCode));
  });

  it("copies the code to the clipboard", async () => {
    createFakeServer({ embedCode });
    const { user } = renderAdmin({ route: "/site" });
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const copy = await screen.findByRole("button", { name: "Copy install code" });
    await waitFor(() => expect(copy).toBeEnabled());

    await user.click(copy);

    expect(writeText).toHaveBeenCalledExactlyOnceWith(embedCode);
    expect(await screen.findByText("Install code copied")).toBeVisible();
  });

  it.each([
    ["offers no clipboard", undefined],
    ["refuses to copy", { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) }],
  ])("asks the merchant to copy by hand when the browser %s", async (_name, clipboard) => {
    createFakeServer({ embedCode });
    const { user } = renderAdmin({ route: "/site" });
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(clipboard as unknown as Clipboard);
    const copy = await screen.findByRole("button", { name: "Copy install code" });
    await waitFor(() => expect(copy).toBeEnabled());

    await user.click(copy);

    expect(await screen.findByText(/^Your browser did not copy the code\. It is selected now/)).toBeVisible();
    expect(window.getSelection()?.toString()).toBe(embedCode);
    expect(screen.queryByText("Install code copied")).not.toBeInTheDocument();
  });

  it.each([
    ["is null", null],
    ["is a text", "Welcome"],
    ["is a list", []],
    ["has no code", {}],
  ])("shows why nothing can be copied when a successful answer %s", async (_name, body) => {
    const { server } = createFakeServer({ embedCode });
    server.use(http.get("/api/admin/site", () => HttpResponse.json(body)));
    renderAdmin({ route: "/site" });

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy install code" })).toBeDisabled();
    expect(screen.queryByText("Loading widget install code...")).not.toBeInTheDocument();
  });
});

const savedSettings = makeWidgetSettings({
  color: "#0A7F5B",
  position: "bottom-left",
  darkMode: "dark",
  greeting: "Welcome to Harbor Dental!",
  suggestedQuestions: ["What are your prices?", "Are you open today?"],
  leadForm: {
    email: { enabled: true, required: true },
    phone: { enabled: false, required: false },
    company: { enabled: true, required: false },
  },
  showSources: false,
});

const saveButton = () => screen.getByRole("button", { name: "Save" });
const discardButton = () => screen.getByRole("button", { name: "Discard changes" });
const colorText = () => screen.getByRole("textbox", { name: "Brand colour" });
const colorPicker = () => screen.getByLabelText("Pick the brand colour");
const greeting = () => screen.getByRole("textbox", { name: "Greeting" });
const questions = () => screen.queryAllByRole<HTMLInputElement>("textbox", { name: /^Question \d$/ });
const addQuestion = () => screen.queryByRole("button", { name: "Add question" });
const leadField = (field: string, name: "Ask" | "Required") =>
  within(screen.getByRole("group", { name: field })).getByRole("checkbox", { name });

/** Opens the page and waits for the form. */
async function openForm(widgetSettings = makeWidgetSettings()) {
  const fake = createFakeServer({ widgetSettings });
  const { user } = renderAdmin({ route: "/site" });
  await screen.findByRole("textbox", { name: "Greeting" });
  const saves = () => fake.requests.filter(({ method }) => method === "PUT");
  return { ...fake, user, saves };
}

describe("the widget settings", () => {
  it("fill the form with what is saved", async () => {
    await openForm(savedSettings);

    expect(colorText()).toHaveValue("#0A7F5B");
    expect(colorPicker()).toHaveValue("#0a7f5b");
    const position = within(screen.getByRole("radiogroup", { name: "Position" }));
    expect(position.getByRole("radio", { name: "Left" })).toBeChecked();
    expect(position.getByRole("radio", { name: "Right" })).not.toBeChecked();
    const theme = within(screen.getByRole("radiogroup", { name: "Theme" }));
    expect(theme.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(greeting()).toHaveValue("Welcome to Harbor Dental!");
    expect(questions().map(({ value }) => value)).toEqual(["What are your prices?", "Are you open today?"]);
    expect(leadField("Email", "Ask")).toBeChecked();
    expect(leadField("Email", "Required")).toBeChecked();
    expect(leadField("Phone", "Ask")).not.toBeChecked();
    expect(leadField("Phone", "Required")).toBeDisabled();
    expect(leadField("Company", "Ask")).toBeChecked();
    expect(leadField("Company", "Required")).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: 'Show "Powered by Janua"' })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Link the pages an answer is based on" })).not.toBeChecked();
  });

  it("are saved exactly as the form has them", async () => {
    const { user, saves } = await openForm();

    await user.clear(colorText());
    await user.type(colorText(), "#ffcc00");
    await user.click(screen.getByRole("radio", { name: "Left" }));
    await user.click(screen.getByRole("radio", { name: "Light" }));
    await user.clear(greeting());
    await user.type(greeting(), "Hello there");
    await user.click(addQuestion()!);
    await user.keyboard("Where are you?");
    await user.click(leadField("Email", "Required"));
    await user.click(leadField("Phone", "Ask"));
    await user.click(leadField("Company", "Ask"));
    await user.click(screen.getByRole("checkbox", { name: 'Show "Powered by Janua"' }));
    await user.click(screen.getByRole("checkbox", { name: "Link the pages an answer is based on" }));
    await user.click(saveButton());

    expect(await screen.findByText("Widget settings saved")).toBeVisible();
    expect(saves().map(({ path, body }) => ({ path, body }))).toEqual([
      {
        path: "/api/admin/widget-settings",
        body: {
          color: "#ffcc00",
          position: "bottom-left",
          darkMode: "light",
          greeting: "Hello there",
          suggestedQuestions: ["Where are you?"],
          leadForm: {
            email: { enabled: true, required: true },
            phone: { enabled: false, required: false },
            company: { enabled: true, required: false },
          },
          showBranding: false,
          showSources: false,
        },
      },
    ]);
  });

  it("can only be saved or discarded while something has changed", async () => {
    const { user } = await openForm();
    expect(saveButton()).toBeDisabled();
    expect(discardButton()).toBeDisabled();

    await user.type(greeting(), "!");
    expect(saveButton()).toBeEnabled();
    expect(discardButton()).toBeEnabled();

    await user.type(greeting(), "{Backspace}");
    expect(saveButton()).toBeDisabled();
    expect(discardButton()).toBeDisabled();
  });

  it("cannot be saved or discarded again while a save is running", async () => {
    const { server, user, saves } = await openForm();
    const { release } = holdAnswer(server, "put", "/api/admin/widget-settings");

    await user.type(greeting(), " Ask away.");
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(discardButton()).toBeDisabled();

    release();
    expect(await screen.findByText("Widget settings saved")).toBeVisible();
    expect(saves()).toHaveLength(1);
  });

  it("return to what the server saved, not to what was loaded, when changes are discarded", async () => {
    const { user } = await openForm();
    await user.clear(greeting());
    await user.type(greeting(), "  Good morning  ");
    await user.click(saveButton());
    await screen.findByText("Widget settings saved");
    // The server trims it.
    expect(greeting()).toHaveValue("Good morning");
    expect(saveButton()).toBeDisabled();

    await user.type(greeting(), " and welcome");
    await user.click(leadField("Phone", "Ask"));
    await user.click(discardButton());

    expect(greeting()).toHaveValue("Good morning");
    expect(leadField("Phone", "Ask")).toBeChecked();
    expect(leadField("Phone", "Required")).toBeEnabled();
    expect(saveButton()).toBeDisabled();
  });

  it("keep what is typed while a save is running, as an unsaved change", async () => {
    const { server, user, saves } = await openForm();
    const { release } = holdAnswer(server, "put", "/api/admin/widget-settings");
    await user.click(screen.getByRole("radio", { name: "Left" }));
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());

    await user.type(greeting(), " Ask away.");
    await user.click(addQuestion()!);
    await user.keyboard("Where are you?");
    release();
    await screen.findByText("Widget settings saved");

    expect(greeting()).toHaveValue("Hi! How can I help today? Ask away.");
    expect(questions().map(({ value }) => value)).toEqual(["Where are you?"]);
    expect(screen.getByRole("radio", { name: "Left" })).toBeChecked();
    expect(saveButton()).toBeEnabled();

    await user.click(discardButton());
    expect(greeting()).toHaveValue("Hi! How can I help today?");
    expect(questions()).toHaveLength(0);
    expect(screen.getByRole("radio", { name: "Left" })).toBeChecked();
    expect(saves()).toHaveLength(1);
  });

  it("keep the focus and what is typed in a question when a save finishes", async () => {
    const { server, user } = await openForm(makeWidgetSettings({ suggestedQuestions: ["Open"] }));
    const { release } = holdAnswer(server, "put", "/api/admin/widget-settings");
    await user.click(screen.getByRole("radio", { name: "Left" }));
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());

    await user.click(questions()[0]!);
    await user.keyboard("ab");
    release();
    await screen.findByText("Widget settings saved");
    await user.keyboard("cd");

    expect(questions().map(({ value }) => value)).toEqual(["Openabcd"]);
    expect(questions()[0]).toHaveFocus();
    expect(saveButton()).toBeEnabled();
    await user.click(discardButton());
    expect(questions().map(({ value }) => value)).toEqual(["Open"]);
    expect(saveButton()).toBeDisabled();
  });

  it("keep the focus in the question whose Enter saved them", async () => {
    const { user } = await openForm();

    await user.click(addQuestion()!);
    await user.keyboard("Open today? {Enter}");
    await screen.findByText("Widget settings saved");

    expect(questions()[0]).toHaveFocus();
    // The server trims it.
    expect(questions()[0]).toHaveValue("Open today?");
    expect(saveButton()).toBeDisabled();
  });

  it("say next to Save that there are unsaved changes, or fields to correct", async () => {
    const { user, saves } = await openForm();
    const reason = "Not saved. Check the fields marked in red.";
    expect(screen.queryByText("You have unsaved changes.")).not.toBeInTheDocument();

    await user.clear(greeting());
    expect(screen.getByText("You have unsaved changes.")).toBeVisible();
    await user.click(saveButton());
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.queryByText("You have unsaved changes.")).not.toBeInTheDocument();
    expect(saves()).toHaveLength(0);

    await user.type(greeting(), "Hello");
    expect(await screen.findByText("You have unsaved changes.")).toBeVisible();
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });

  it("say next to Save why they were not saved, until the changes are discarded", async () => {
    const { user, failNext } = await openForm();
    failNext("PUT", "/api/admin/widget-settings", 500, "SERVER_ERROR", "The database is unavailable");
    await user.type(greeting(), "!");
    await user.click(saveButton());

    expect(await screen.findByText("Not saved: The database is unavailable")).toBeVisible();
    await user.click(discardButton());
    expect(screen.queryByText(/^Not saved/)).not.toBeInTheDocument();
  });

  it("are loaded after a save that was still running when the page was left", async () => {
    const { server, user } = await openForm();
    const { release } = holdAnswer(server, "put", "/api/admin/widget-settings");
    await user.click(screen.getByRole("radio", { name: "Left" }));
    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());

    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    await user.click(screen.getByRole("link", { name: "Website Widget" }));
    expect(await screen.findByText("Loading widget settings...")).toBeVisible();
    release();

    expect(await screen.findByRole("radio", { name: "Left" })).toBeChecked();
  });

  it("show the server's message when it refuses them, and keep the form as it is", async () => {
    const { user, failNext } = await openForm();
    failNext("PUT", "/api/admin/widget-settings", 400, "REQUEST_INVALID", "greeting: Not this one");

    await user.type(greeting(), " Ask away.");
    await user.click(saveButton());

    expect(await screen.findByText("greeting: Not this one")).toBeVisible();
    expect(greeting()).toHaveValue("Hi! How can I help today? Ask away.");
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByText("Widget settings saved")).not.toBeInTheDocument();
  });

  it("show why they could not be loaded, without a form", async () => {
    const { failNext } = createFakeServer();
    failNext("GET", "/api/admin/widget-settings", 500, "SERVER_ERROR", "Internal server error");
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    expect(screen.queryByText("Loading widget settings...")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.getByTitle("Widget preview")).toBeVisible();
  });

  it("are not shown when the answer lacks a field, which saving would lose", async () => {
    const { server } = createFakeServer();
    const settings = { ...makeWidgetSettings(), leadForm: undefined };
    server.use(http.get("/api/admin/widget-settings", () => HttpResponse.json({ settings })));
    renderAdmin({ route: "/site" });

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});

describe("the brand colour", () => {
  it("keeps the text and the colour input in step", async () => {
    const { user } = await openForm();

    await user.clear(colorText());
    await user.type(colorText(), "#FFCC0");
    // Not a whole colour yet.
    expect(colorPicker()).toHaveValue("#232b3b");
    await user.type(colorText(), "0");
    expect(colorPicker()).toHaveValue("#ffcc00");

    fireEvent.change(colorPicker(), { target: { value: "#0a7f5b" } });
    expect(colorText()).toHaveValue("#0A7F5B");
    expect(saveButton()).toBeEnabled();

    await user.click(discardButton());
    expect(colorText()).toHaveValue("#232B3B");
    expect(colorPicker()).toHaveValue("#232b3b");
  });

  it("is not saved while it is not a colour", async () => {
    const { user, saves } = await openForm();

    await user.clear(colorText());
    await user.type(colorText(), "green");
    await user.click(saveButton());

    expect(await screen.findByText("Enter a colour such as #232B3B")).toBeVisible();
    expect(colorText()).toBeInvalid();
    expect(colorText()).toHaveAccessibleDescription("Enter a colour such as #232B3B");
    expect(saves()).toHaveLength(0);

    fireEvent.change(colorPicker(), { target: { value: "#0a7f5b" } });
    await waitFor(() => expect(screen.queryByText("Enter a colour such as #232B3B")).not.toBeInTheDocument());
  });
});

describe("the first message", () => {
  it.each([
    ["is empty", "   ", "Enter a greeting"],
    ["is too long", "a".repeat(301), "The greeting can be at most 300 characters"],
  ])("is not saved when the greeting %s", async (_name, value, message) => {
    const { user, saves } = await openForm();

    fireEvent.change(greeting(), { target: { value } });
    await user.click(saveButton());

    expect(await screen.findByText(message)).toBeVisible();
    expect(greeting()).toHaveAccessibleDescription(message);
    expect(saves()).toHaveLength(0);
  });

  it("has up to four suggested questions", async () => {
    const { user } = await openForm();

    for (const question of ["One?", "Two?", "Three?", "Four?"]) {
      await user.click(addQuestion()!);
      // The new field has the focus.
      await user.keyboard(question);
    }
    expect(addQuestion()).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove question 2" }));
    expect(questions().map(({ value }) => value)).toEqual(["One?", "Three?", "Four?"]);
    expect(addQuestion()).toBeVisible();
    // Not lost with the button, so that Tab goes on from here.
    expect(screen.getByRole("group", { name: "Suggested questions (up to 4)" })).toHaveFocus();
  });

  it("is not saved with a question that is empty or too long", async () => {
    const { user, saves } = await openForm(makeWidgetSettings({ suggestedQuestions: ["One?"] }));

    await user.click(addQuestion()!);
    fireEvent.change(questions()[0]!, { target: { value: "a".repeat(81) } });
    await user.click(saveButton());

    await waitFor(() => expect(questions()[0]).toHaveAccessibleDescription("A question can be at most 80 characters"));
    expect(questions()[1]).toHaveAccessibleDescription("Enter a question or remove it");
    expect(saves()).toHaveLength(0);
  });

  it("is not saved with the same question twice", async () => {
    const { user, saves } = await openForm(makeWidgetSettings({ suggestedQuestions: ["One?"] }));

    await user.click(addQuestion()!);
    // Neither spaces nor capitals make it another question.
    await user.keyboard("one? ");
    await user.click(saveButton());
    expect(await screen.findByText("Two questions are the same")).toBeVisible();
    expect(screen.getByRole("group", { name: "Suggested questions (up to 4)" })).toHaveAccessibleDescription(
      "Two questions are the same",
    );
    expect(saves()).toHaveLength(0);

    await user.type(questions()[0]!, "?");
    await waitFor(() => expect(screen.queryByText("Two questions are the same")).not.toBeInTheDocument());
    await user.click(saveButton());
    expect(await screen.findByText("Widget settings saved")).toBeVisible();
  });
});

describe("a repeated question", () => {
  it("is no longer reported once it is removed", async () => {
    const { user, saves } = await openForm(makeWidgetSettings({ suggestedQuestions: ["One?"] }));
    await user.click(addQuestion()!);
    await user.keyboard("One?");
    await user.click(saveButton());
    await screen.findByText("Two questions are the same");

    await user.click(screen.getByRole("button", { name: "Remove question 2" }));

    await waitFor(() => expect(screen.queryByText("Two questions are the same")).not.toBeInTheDocument());
    // Back to what is saved.
    expect(saveButton()).toBeDisabled();
    expect(saves()).toHaveLength(0);
  });
});

describe("the lead form", () => {
  it("cannot require a field that it does not ask for", async () => {
    const { user } = await openForm();
    await user.click(leadField("Email", "Required"));
    expect(leadField("Email", "Required")).toBeChecked();

    await user.click(leadField("Email", "Ask"));
    expect(leadField("Email", "Required")).not.toBeChecked();
    expect(leadField("Email", "Required")).toBeDisabled();

    await user.click(leadField("Email", "Ask"));
    expect(leadField("Email", "Required")).not.toBeChecked();
    expect(leadField("Email", "Required")).toBeEnabled();
  });

  it("is not saved with a field that is required but not asked, as the server would refuse it", async () => {
    const { leadForm } = makeWidgetSettings();
    // The checkboxes do not allow this, so it has to come from the server.
    const company = { enabled: false, required: true };
    const { user, saves } = await openForm(makeWidgetSettings({ leadForm: { ...leadForm, company } }));
    const message = "A field that is not asked cannot be required";

    await user.type(greeting(), "!");
    await user.click(saveButton());
    expect(await screen.findByText(message)).toBeVisible();
    expect(leadField("Company", "Required")).toHaveAccessibleDescription(message);
    expect(saves()).toHaveLength(0);

    await user.click(leadField("Company", "Ask"));
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  });

  it("is not saved without both email and phone", async () => {
    const { user, saves } = await openForm();
    const message = "Ask for an email or a phone number, so that you can reach the visitor";

    await user.click(leadField("Email", "Ask"));
    await user.click(leadField("Phone", "Ask"));
    await user.click(saveButton());
    expect(await screen.findByText(message)).toBeVisible();
    expect(leadField("Email", "Ask")).toHaveAccessibleDescription(message);
    expect(leadField("Phone", "Ask")).toHaveAccessibleDescription(message);
    expect(saves()).toHaveLength(0);

    await user.click(leadField("Phone", "Ask"));
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  });
});

describe("the preview", () => {
  /** The title that visitors see. The server decides on it. */
  const siteName = "Harbor Dental";

  /** jsdom loads nothing into the frame, so the test says that the widget in it is ready. */
  function spyOnPreview() {
    const frame = screen.getByTitle<HTMLIFrameElement>("Widget preview");
    const frameWindow = frame.contentWindow!;
    const postMessage = vi.spyOn(frameWindow, "postMessage").mockImplementation(() => undefined);
    const sendReady = ({ source = frameWindow as Window, origin = window.location.origin } = {}) =>
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { data: { type: "janua-preview-ready" }, source, origin }));
      });
    return { frame, postMessage, sendReady };
  }

  it("gets the settings when it is ready and after every change", async () => {
    const { user } = await openForm(savedSettings);
    const { frame, postMessage, sendReady } = spyOnPreview();
    expect(frame).toHaveAttribute("src", "/widget-preview");
    expect(postMessage).not.toHaveBeenCalled();

    sendReady();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: "janua-preview", settings: { ...savedSettings, siteName }, view: "chat" },
      window.location.origin,
    );

    await user.click(leadField("Company", "Ask"));
    const changed = {
      ...savedSettings,
      leadForm: { ...savedSettings.leadForm, company: { enabled: false, required: false } },
    };
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "janua-preview", settings: { ...changed, siteName }, view: "chat" },
      window.location.origin,
    );

    // Also while the form could not be saved like this.
    await user.clear(greeting());
    await user.click(addQuestion()!);
    expect(postMessage).toHaveBeenLastCalledWith(
      {
        type: "janua-preview",
        settings: {
          ...changed,
          siteName,
          greeting: "",
          suggestedQuestions: [...savedSettings.suggestedQuestions, ""],
        },
        view: "chat",
      },
      window.location.origin,
    );

    await user.click(discardButton());
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "janua-preview", settings: { ...savedSettings, siteName }, view: "chat" },
      window.location.origin,
    );
  });

  it("gets nothing when nothing has changed, which would restart the conversation in it", async () => {
    const { user } = await openForm();
    const { postMessage, sendReady } = spyOnPreview();
    sendReady();

    await user.click(greeting());
    await user.tab();

    expect(postMessage).toHaveBeenCalledOnce();
  });

  it("switches between the chat and the lead form", async () => {
    const { user } = await openForm();
    const { postMessage, sendReady } = spyOnPreview();
    sendReady();
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Lead form" }));

    expect(screen.getByRole("button", { name: "Lead form" })).toHaveAttribute("aria-pressed", "true");
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "janua-preview", settings: { ...makeWidgetSettings(), siteName }, view: "lead-form" },
      window.location.origin,
    );
  });

  it("gets the settings again when it has loaded again", async () => {
    await openForm();
    const { postMessage, sendReady } = spyOnPreview();

    sendReady();
    sendReady();

    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it("listens to nothing but its own window and origin", async () => {
    await openForm();
    const { postMessage, sendReady } = spyOnPreview();

    sendReady({ source: window });
    sendReady({ origin: "https://elsewhere.example" });

    expect(postMessage).not.toHaveBeenCalled();

    sendReady();
    expect(postMessage).toHaveBeenCalledOnce();
  });

  it("shows the defaults when the settings could not be loaded", async () => {
    const { failNext } = createFakeServer();
    failNext("GET", "/api/admin/widget-settings", 500, "SERVER_ERROR", "Internal server error");
    renderAdmin({ route: "/site" });
    await screen.findByRole("alert");
    const { postMessage, sendReady } = spyOnPreview();

    sendReady();

    // Without settings, the widget takes its defaults.
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: "janua-preview", settings: undefined, view: "chat" },
      window.location.origin,
    );
  });
});
