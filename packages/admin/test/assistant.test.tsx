import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { createFakeServer, makeAssistantSettings, type FakeState } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const PATH = "/api/admin/assistant-settings";
const field = (name: string) => screen.getByRole("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });
const words = () =>
  screen.queryAllByRole<HTMLInputElement>("textbox", { name: /^Word \d+$/ }).map(({ value }) => value);

async function openPage(seed: Partial<FakeState> = {}) {
  const fake = createFakeServer(seed);
  const { user } = renderAdmin({ route: "/assistant" });
  await screen.findByRole("textbox", { name: "Answers per day" });
  const saves = () => fake.requests.filter(({ method }) => method === "PUT").map(({ body }) => body);
  return { ...fake, user, saves };
}

describe("the Assistant page", () => {
  it("shows what is saved, and today's answers", async () => {
    const assistantSettings = makeAssistantSettings({ dailyAnswerLimit: 200, triggerWords: ["quote", "book"] });
    await openPage({ assistantSettings, answersToday: 37 });

    expect(field("Answers per day")).toHaveValue("200");
    expect(screen.getByText("37 of 200 answers today. The count starts again at 00:00 UTC.")).toBeVisible();
    expect(words()).toEqual(["quote", "book"]);
    expect(field("Role and tone")).toHaveValue(assistantSettings.prompts.system);
    expect(button("Save")).toBeDisabled();
    expect(button("Discard changes")).toBeDisabled();
  });

  it("saves everything as the form has it", async () => {
    const { user, saves } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords: ["quote"] }) });

    await user.clear(field("Answers per day"));
    await user.type(field("Answers per day"), "50");
    await user.click(button("Add word"));
    await user.keyboard("sauna");
    await user.click(button("Remove word 1"));
    await user.type(field("Handing over to a person"), " Be brief.");
    await user.click(button("Save"));

    expect(await screen.findByText("Assistant settings saved")).toBeVisible();
    const { prompts } = makeAssistantSettings();
    expect(saves()).toEqual([
      {
        dailyAnswerLimit: 50,
        triggerWords: ["sauna"],
        prompts: { ...prompts, handoff: `${prompts.handoff} Be brief.` },
      },
    ]);
    expect(button("Save")).toBeDisabled();
  });

  it("has no limit when the field is empty", async () => {
    const { user, saves } = await openPage({ answersToday: 37 });

    await user.clear(field("Answers per day"));
    await user.click(button("Save"));

    expect(await screen.findByText("37 answers today. There is no limit.")).toBeVisible();
    expect(saves()).toMatchObject([{ dailyAnswerLimit: null }]);
  });

  it.each([
    ["1,000", 1_000],
    ["1,000,000", 1_000_000],
  ])("takes the limit %s, as the page writes numbers", async (limit, dailyAnswerLimit) => {
    const { user, saves } = await openPage();

    await user.clear(field("Answers per day"));
    await user.type(field("Answers per day"), limit);
    await user.click(button("Save"));

    expect(await screen.findByText(`0 of ${limit} answers today. The count starts again at 00:00 UTC.`)).toBeVisible();
    expect(saves()).toMatchObject([{ dailyAnswerLimit }]);
  });

  it.each(["0", "0,000", "-5", "1.5", "1,5", ",", "many", "1000001", "1,000,001"])(
    "does not send the limit %s",
    async (limit) => {
      const { user, saves } = await openPage();

      await user.clear(field("Answers per day"));
      await user.type(field("Answers per day"), limit);
      await user.click(button("Save"));

      expect(
        await screen.findByText("Enter a whole number from 1 to 1,000,000, or nothing for no limit"),
      ).toBeVisible();
      expect(field("Answers per day")).toBeInvalid();
      expect(saves()).toHaveLength(0);
    },
  );

  it("does not send a prompt that lost its knowledge", async () => {
    const { user, saves } = await openPage();

    await user.clear(field("Knowledge"));
    await user.type(field("Knowledge"), "Use what you know.");
    await user.click(button("Save"));

    expect(await screen.findByText("Keep {{knowledge_context}} in this prompt")).toBeVisible();
    expect(field("Knowledge")).toBeInvalid();
    expect(saves()).toHaveLength(0);
  });

  it("names a placeholder that does not exist", async () => {
    const { user, saves } = await openPage();

    await user.clear(field("Role and tone"));
    // user-event reads a doubled brace as one that is typed.
    await user.type(field("Role and tone"), "Work for {{{{busines_name}}.");
    await user.click(button("Save"));

    expect(await screen.findByText("Unknown placeholder {{busines_name}}")).toBeVisible();
    expect(saves()).toHaveLength(0);
  });

  it("does not send the same word twice", async () => {
    const { user, saves } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords: ["quote"] }) });

    await user.click(button("Add word"));
    await user.keyboard("Quote");
    await user.click(button("Save"));

    expect(await screen.findByText("Two words are the same")).toBeVisible();
    expect(saves()).toHaveLength(0);
  });

  it("resets one prompt to its default, which is stored only by saving", async () => {
    const defaults = makeAssistantSettings();
    const assistantSettings = makeAssistantSettings({
      prompts: { ...defaults.prompts, system: "My own.", handoff: "My own handover." },
    });
    const { user, saves } = await openPage({ assistantSettings });

    await user.click(button("Reset Role and tone to default"));
    expect(field("Role and tone")).toHaveValue(defaults.prompts.system);
    expect(field("Handing over to a person")).toHaveValue("My own handover.");
    expect(saves()).toHaveLength(0);
    // Nothing to reset.
    expect(button("Reset Role and tone to default")).toBeDisabled();

    await user.click(button("Save"));
    await screen.findByText("Assistant settings saved");
    expect(saves()).toMatchObject([{ prompts: { system: defaults.prompts.system, handoff: "My own handover." } }]);
  });

  it("keeps what is typed while a save is running, as an unsaved change", async () => {
    const { server, user } = await openPage();
    const { release } = holdAnswer(server, "put", PATH);
    await user.type(field("Role and tone"), " First.");
    await user.click(button("Save"));
    await waitFor(() => expect(button("Save")).toBeDisabled());

    await user.type(field("Role and tone"), " Second.");
    release();
    await screen.findByText("Assistant settings saved");

    const { system } = makeAssistantSettings().prompts;
    expect(field("Role and tone")).toHaveValue(`${system} First. Second.`);
    await user.click(button("Discard changes"));
    expect(field("Role and tone")).toHaveValue(`${system} First.`);
  });

  it("shows the server's message when it refuses the settings, and keeps the form", async () => {
    const { user, failNext } = await openPage();
    failNext("PUT", PATH, 400, "REQUEST_INVALID", "prompts.system: Not this one");

    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));

    expect(
      await screen.findByText("The assistant's settings could not be saved: prompts.system: Not this one"),
    ).toBeVisible();
    expect(button("Save")).toBeEnabled();
  });

  it("shows no form when the answer lacks a field, which saving would lose", async () => {
    const { server } = createFakeServer();
    server.use(http.get(PATH, () => HttpResponse.json({ settings: {}, defaults: {}, answersToday: 0 })));
    renderAdmin({ route: "/assistant" });

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("lists the placeholders, and says next to a prompt which one it uses", async () => {
    await openPage();

    expect(
      screen.getByText(
        /^Janua fills in {{business_name}}, {{business_info_json}}, {{knowledge_context}} and {{user_message}}\./,
      ),
    ).toBeVisible();
    expect(field("Knowledge")).toHaveAccessibleDescription(/{{knowledge_context}}/);
    expect(field("Role and tone")).toHaveAccessibleDescription(/{{business_name}}/);
    expect(field("Answers per day")).toHaveAccessibleDescription(/Leave it empty for no limit\./);
  });

  it("sends an example in JSON that ends in two braces", async () => {
    const { user, saves } = await openPage();

    await user.clear(field("Role and tone"));
    await user.type(field("Role and tone"), 'Think of {{"a":{{"b":1}}.');
    await user.click(button("Save"));

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(field("Role and tone")).toHaveValue('Think of {"a":{"b":1}}.');
  });

  it("does not send a placeholder that is not closed", async () => {
    const { user, saves } = await openPage();

    await user.clear(field("Role and tone"));
    await user.type(field("Role and tone"), "Work for {{{{business_name}.");
    await user.click(button("Save"));

    expect(await screen.findByText(/^A {{ does not open a placeholder\./)).toBeVisible();
    expect(saves()).toHaveLength(0);
  });

  it.each(["{business_name}}", "business_name}}", "{ {business_name}}"])(
    "does not send %s, which the model would get as it is",
    async (text) => {
      const { user, saves } = await openPage();

      await user.clear(field("Role and tone"));
      await user.click(field("Role and tone"));
      await user.paste(`Work for ${text}.`);
      await user.click(button("Save"));

      expect(
        await screen.findByText(/^The }} after business_name closes no placeholder\. Write {{business_name}}/),
      ).toBeVisible();
      expect(saves()).toHaveLength(0);
    },
  );

  it.each([
    ["Role and tone", "", "Enter a text, or reset it to the default"],
    ["Handing over to a person", "a".repeat(4_001), "A prompt can be at most 4,000 characters"],
  ])("does not send the prompt %s when it is empty or too long", async (name, text, message) => {
    const { user, saves } = await openPage();

    await user.clear(field(name));
    if (text) await user.click(field(name)).then(() => user.paste(text));
    await user.click(button("Save"));

    expect(await screen.findByText(message)).toBeVisible();
    expect(field(name)).toHaveFocus();
    expect(saves()).toHaveLength(0);
  });

  it("takes up to 50 words, and also none", async () => {
    const triggerWords = Array.from({ length: 49 }, (_, index) => `word ${index}`);
    const { user, saves } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords }) });

    await user.click(button("Add word"));
    expect(screen.queryByRole("button", { name: "Add word" })).not.toBeInTheDocument();
    expect(words()).toHaveLength(50);
    for (let count = 0; count < 50; count++) await user.click(button("Remove word 1"));
    await user.click(button("Save"));

    await screen.findByText("Assistant settings saved");
    expect(saves()).toMatchObject([{ triggerWords: [] }]);
  });

  it("shows today's answers as the server counted them at the save", async () => {
    const { state, user } = await openPage({ answersToday: 1 });
    state.answersToday = 40;

    await user.clear(field("Answers per day"));
    await user.type(field("Answers per day"), "60");
    // The limit in use, until the new one is saved.
    expect(screen.getByText(/^1 of 500 answers today\./)).toBeVisible();
    await user.click(button("Save"));

    expect(await screen.findByText(/^40 of 60 answers today\./)).toBeVisible();
  });

  it("shows what the server refuses at the fields that it names, until they change", async () => {
    const { user, failNext } = await openPage({
      assistantSettings: makeAssistantSettings({ triggerWords: ["a", "b"] }),
    });
    failNext(
      "PUT",
      PATH,
      400,
      "REQUEST_INVALID",
      "prompts.system: Not this one; triggerWords.1: Not this word; dailyAnswerLimit: Not so many",
    );
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));

    expect(await screen.findByText("Not this one")).toBeVisible();
    expect(field("Role and tone")).toBeInvalid();
    expect(field("Word 1")).toBeValid();
    expect(field("Word 2")).toHaveAccessibleDescription("Not this word");
    expect(field("Answers per day")).toHaveAccessibleDescription(/^Not so many/);

    await user.type(field("Role and tone"), " Less.");
    expect(field("Role and tone")).toBeValid();
    await user.click(button("Save"));
    expect(await screen.findByText("Assistant settings saved")).toBeVisible();
    expect(field("Word 2")).toBeValid();
  });

  it("says next to Save that there are unsaved changes, and that saving them failed", async () => {
    const { user, failNext } = await openPage();
    expect(screen.queryByText("You have unsaved changes.")).not.toBeInTheDocument();
    await user.type(field("Role and tone"), " More.");
    expect(screen.getByText("You have unsaved changes.")).toBeVisible();
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");

    await user.click(button("Save"));

    expect(await screen.findByText("Not saved: The database is unavailable")).toBeVisible();
    await user.click(button("Discard changes"));
    expect(screen.queryByText(/^Not saved/)).not.toBeInTheDocument();
    expect(field("Role and tone")).toHaveValue(makeAssistantSettings().prompts.system);
  });

  it("shows what was saved when the page is opened again while a save is running", async () => {
    const { server, user } = await openPage();
    const { release } = holdAnswer(server, "put", PATH);
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));
    await waitFor(() => expect(button("Save")).toBeDisabled());

    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    await user.click(screen.getByRole("link", { name: "Assistant" }));
    expect(screen.getByText("Loading the assistant's settings...")).toBeVisible();
    release();

    expect(await screen.findByRole("textbox", { name: "Role and tone" })).toHaveValue(
      `${makeAssistantSettings().prompts.system} More.`,
    );
  });

  it("says on another page what failed when a save fails after the page was left", async () => {
    const { server, user, failNext } = await openPage();
    const { release } = holdAnswer(server, "put", PATH);
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));
    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    release();

    expect(
      await screen.findByText("The assistant's settings could not be saved: The database is unavailable"),
    ).toBeVisible();
  });

  it("does not say on another page that the settings were not saved when the connection broke", async () => {
    const { server, user } = await openPage();
    server.use(http.put(PATH, () => HttpResponse.error()));
    const { release } = holdAnswer(server, "put", PATH);
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));
    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    release();

    expect(
      await screen.findByText(/^The assistant's settings may not have been saved: Could not reach the server\./),
    ).toBeVisible();
  });

  it("says next to Save that fields have to be corrected, until they are", async () => {
    const { user, saves } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords: ["quote"] }) });
    const reason = "Not saved. Check the fields marked in red.";
    await user.click(field("Role and tone"));
    await user.paste(" Work for {{busines_name}}.");
    await user.click(button("Add word"));
    expect(screen.queryByText(reason)).not.toBeInTheDocument();

    await user.click(button("Save"));
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.queryByText("You have unsaved changes.")).not.toBeInTheDocument();
    expect(saves()).toHaveLength(0);

    await user.type(field("Word 2"), "book");
    expect(field("Word 2")).toBeValid();
    expect(screen.getByText(reason)).toBeVisible();
    await user.clear(field("Role and tone"));
    await user.type(field("Role and tone"), "Be kind.");
    expect(await screen.findByText("You have unsaved changes.")).toBeVisible();
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });

  it("says next to Save that a refused field has to be corrected, until it is", async () => {
    const { user, failNext } = await openPage();
    failNext("PUT", PATH, 400, "REQUEST_INVALID", "prompts.system: Not this one");
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));
    expect(await screen.findByText("Not saved. Check the fields marked in red.")).toBeVisible();

    await user.type(field("Role and tone"), " Less.");

    expect(await screen.findByText("You have unsaved changes.")).toBeVisible();
    expect(screen.queryByText(/^Not saved/)).not.toBeInTheDocument();
  });

  it("shows what is wrong with a prompt above its text, which can be longer than the screen", async () => {
    const { user } = await openPage();
    await user.clear(field("Role and tone"));
    await user.click(button("Save"));

    const message = await screen.findByText("Enter a text, or reset it to the default");
    expect(message.compareDocumentPosition(field("Role and tone"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("keeps the focus and what is typed in a word when a save finishes", async () => {
    const { server, user } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords: ["quote"] }) });
    const { release } = holdAnswer(server, "put", PATH);
    await user.type(field("Role and tone"), " More.");
    await user.click(button("Save"));
    await waitFor(() => expect(button("Save")).toBeDisabled());

    await user.click(field("Word 1"));
    await user.keyboard("ab");
    release();
    await screen.findByText("Assistant settings saved");
    await user.keyboard("cd");

    expect(words()).toEqual(["quoteabcd"]);
    expect(field("Word 1")).toHaveFocus();
    expect(button("Save")).toBeEnabled();
    await user.click(button("Discard changes"));
    expect(words()).toEqual(["quote"]);
    expect(button("Save")).toBeDisabled();
  });

  it("keeps the focus in the word whose Enter saved the form, and shows it as it was saved", async () => {
    const { user, saves } = await openPage({ assistantSettings: makeAssistantSettings({ triggerWords: ["quote"] }) });

    await user.click(button("Add word"));
    await user.keyboard("sauna {Enter}");
    await screen.findByText("Assistant settings saved");

    expect(saves()).toMatchObject([{ triggerWords: ["quote", "sauna"] }]);
    expect(field("Word 2")).toHaveFocus();
    // The server trims it.
    expect(words()).toEqual(["quote", "sauna"]);
    expect(button("Save")).toBeDisabled();
    // As before the first save: nothing is wrong until the next one.
    await user.click(button("Add word"));
    expect(field("Word 3")).toBeValid();
  });

  it("shows why the settings could not be loaded, without a form", async () => {
    const { failNext } = createFakeServer();
    failNext("GET", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    renderAdmin({ route: "/assistant" });

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.queryByText("Loading the assistant's settings...")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
