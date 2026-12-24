import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { createFakeServer, makeSource, type RecordedRequest } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const SOURCES = "/api/admin/knowledge-sources";

const sent = (requests: RecordedRequest[], method: string) =>
  requests.filter((request) => request.method === method && request.path.startsWith(SOURCES));

/** A time as the list writes it, in the language of the test run. */
const shortDate = (value: string, year?: "numeric") =>
  new Date(value).toLocaleString(undefined, {
    year,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const website = (overrides: Parameters<typeof makeSource>[0] = {}) =>
  makeSource({
    id: "source_web",
    type: "website",
    name: "harbor.example",
    url: "https://harbor.example/",
    text: undefined,
    pagesFound: 12,
    pagesRead: 12,
    passageCount: 87,
    ...overrides,
  });

/** The row of a source, found by its name. */
async function findRow(name: string | RegExp): Promise<HTMLElement> {
  const header = await screen.findByRole("rowheader", { name });
  return header.closest("tr")!;
}

/** The texts of the cells of a row, without the buttons. */
function cells(row: HTMLElement): string[] {
  return [...row.children].slice(0, 5).map((cell) => cell.textContent);
}

const buttons = (row: HTMLElement) =>
  within(row)
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("sources", () => {
  it("lists each source with its type, status, passages and time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-06-01T12:00:00.000Z") });
    createFakeServer({
      sources: [website({ updatedAt: "2026-01-02T09:00:00.000Z" }), makeSource({ passageCount: 6 })],
    });
    renderAdmin({ route: "/knowledge" });

    const table = await screen.findByRole("table", { name: "Sources table" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Name", "Type", "Status", "Passages", "Updated", "Actions"]);
    expect(cells(await findRow("harbor.example"))).toEqual([
      "harbor.example",
      "Website",
      "Ready · 12 pages",
      "87",
      shortDate("2026-01-02T09:00:00.000Z"),
    ]);
    expect(cells(await findRow("Price list"))).toEqual([
      "Price list",
      "Text",
      "Ready",
      "6",
      shortDate("2026-01-01T09:00:00.000Z"),
    ]);
    expect(buttons(await findRow("harbor.example"))).toEqual(["Re-crawl", "Delete"]);
    expect(buttons(await findRow("Price list"))).toEqual(["Edit", "Delete"]);
    expect(screen.queryByText(/Search is by words only/)).not.toBeInTheDocument();
  });

  it("says what to do when there is no source", async () => {
    createFakeServer();
    renderAdmin({ route: "/knowledge" });

    expect(
      await screen.findByText("Add your website or paste text, and the assistant can answer from it."),
    ).toBeVisible();
    expect(screen.queryByRole("table", { name: "Sources table" })).not.toBeInTheDocument();
  });

  it("does not call the list empty when it could not be loaded", async () => {
    const { failNext } = createFakeServer();
    failNext("GET", SOURCES, 500, "SERVER_ERROR", "Internal server error");
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    await waitFor(() => expect(screen.queryByText("Loading sources...")).not.toBeInTheDocument());
    expect(screen.queryByText(/Add your website or paste text/)).not.toBeInTheDocument();
  });

  it("refuses an answer without the list", async () => {
    const { server } = createFakeServer();
    server.use(http.get(SOURCES, () => HttpResponse.json({ searchByMeaning: true }), { once: true }));
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByRole("alert")).toHaveTextContent("The server sent a response the Admin could not read.");
  });

  it("says when search is by words only", async () => {
    createFakeServer({ searchByMeaning: false });
    renderAdmin({ route: "/knowledge" });

    expect(
      await screen.findByText("Search is by words only. Set up OpenAI or Ollama to also search by meaning."),
    ).toBeVisible();
  });

  it("asks every 2 seconds while a website is waiting or being read, and then stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const source = website({ status: "waiting", pagesFound: 0, pagesRead: 0, passageCount: 0 });
    const { requests, state } = createFakeServer({ sources: [source] });
    renderAdmin({ route: "/knowledge" });

    const row = await findRow("harbor.example");
    expect(cells(row).slice(2)).toEqual(["Waiting", "—", "—"]);
    expect(buttons(row)).toEqual(["Delete"]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sent(requests, "GET")).toHaveLength(1);

    state.sources = [{ ...source, status: "reading", pagesFound: 12, pagesRead: 3 }];
    await vi.advanceTimersByTimeAsync(500);
    expect(await screen.findByText("Reading 3 of 12")).toBeVisible();

    state.sources = [website()];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await screen.findByText("Ready · 12 pages")).toBeVisible();

    const asked = sent(requests, "GET").length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent(requests, "GET")).toHaveLength(asked);
  });

  it("does not ask again when every source is ready or failed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { requests } = createFakeServer({
      sources: [makeSource(), website({ status: "failed", error: "the site did not answer" })],
    });
    renderAdmin({ route: "/knowledge" });
    await findRow("Price list");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent(requests, "GET")).toHaveLength(1);
  });

  it("says the year of an update in another year, and the whole time on hover", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2027-06-01T12:00:00.000Z") });
    createFakeServer({ sources: [makeSource()] });
    renderAdmin({ route: "/knowledge" });

    const time = within(await findRow("Price list")).getByText(shortDate("2026-01-01T09:00:00.000Z", "numeric"));
    expect(time).toHaveAttribute("title", new Date("2026-01-01T09:00:00.000Z").toLocaleString());
  });

  it("shows the address of a website that is more than a host", async () => {
    createFakeServer({
      sources: [
        website(),
        website({ id: "source_docs", name: "docs.example", url: "https://docs.example/help/start" }),
      ],
    });
    renderAdmin({ route: "/knowledge" });

    const host = await findRow("harbor.example");
    expect(within(host).getByText("harbor.example")).toHaveAttribute("title", "https://harbor.example/");
    expect(within(host).queryByText("https://harbor.example/")).not.toBeInTheDocument();
    const row = await findRow(/^docs\.example/);
    expect(within(row).getByText("https://docs.example/help/start")).toBeVisible();
  });

  it("keeps the error of a failed action while the list is asked for again and again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { requests, failNext } = createFakeServer({
      sources: [
        website(),
        website({ id: "source_blog", name: "blog.example", url: "https://blog.example/", status: "reading" }),
      ],
    });
    failNext("POST", `${SOURCES}/source_web/recrawl`, 500, "SERVER_ERROR", "Internal server error");
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(within(await findRow("harbor.example")).getByRole("button", { name: "Re-crawl harbor.example" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    const asked = sent(requests, "GET").length;
    await vi.advanceTimersByTimeAsync(4_000);

    expect(sent(requests, "GET").length).toBeGreaterThan(asked);
    expect(screen.getByRole("alert")).toHaveTextContent("Internal server error");
  });

  it("takes its own error away when asking again succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { failNext } = createFakeServer({ sources: [website({ status: "reading" })] });
    renderAdmin({ route: "/knowledge" });
    await findRow("harbor.example");

    failNext("GET", SOURCES, 500, "SERVER_ERROR", "Internal server error");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    await vi.advanceTimersByTimeAsync(2_000);

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("leaves a website alone that the server is already reading", async () => {
    const { state } = createFakeServer({ sources: [website()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = await findRow("harbor.example");

    state.sources = [website({ status: "reading", pagesRead: 3 })];
    await user.click(within(row).getByRole("button", { name: "Re-crawl harbor.example" }));

    expect(await within(row).findByText("Reading 3 of 12")).toBeVisible();
  });

  it.each([
    ["https://harbor.example", "This website is already a source"],
    [
      "https://ada:secret@blog.example",
      "url: The address must start with http:// or https://, without a username or password",
    ],
  ])("shows why the server does not add %s", async (url, message) => {
    createFakeServer({ sources: [website()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add website" }));
    const dialog = await screen.findByRole("dialog", { name: "Add website" });
    await user.type(within(dialog).getByLabelText("Website address"), url);
    await user.click(within(dialog).getByRole("button", { name: "Add website" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  it("keeps the passage count while a website is read again", async () => {
    createFakeServer({ sources: [website({ status: "reading", pagesRead: 4 })] });
    renderAdmin({ route: "/knowledge" });

    expect(cells(await findRow("harbor.example")).slice(2, 4)).toEqual(["Reading 4 of 12", "87"]);
  });

  it("shows why a website failed, and reads it again", async () => {
    const { requests, state } = createFakeServer({
      sources: [website({ status: "failed", error: "the site did not answer", passageCount: 0 })],
    });
    const { user } = renderAdmin({ route: "/knowledge" });

    const row = await findRow("harbor.example");
    expect(within(row).getByText("Failed")).toBeVisible();
    expect(within(row).getByText("the site did not answer")).toHaveAttribute("title", "the site did not answer");
    await user.click(within(row).getByRole("button", { name: "Re-crawl harbor.example" }));

    expect(await within(row).findByText("Waiting")).toBeVisible();
    expect(state.sources[0]).toMatchObject({ pagesFound: 0, pagesRead: 0 });
    expect(sent(requests, "POST").map((request) => request.path)).toEqual([`${SOURCES}/source_web/recrawl`]);
  });

  it("lists the warnings on demand", async () => {
    createFakeServer({
      sources: [website({ warnings: ["Skipped /menu.pdf", "the page limit was reached"] })],
    });
    const { user } = renderAdmin({ route: "/knowledge" });

    const row = await findRow("harbor.example");
    expect(screen.queryByText("Skipped /menu.pdf")).not.toBeInTheDocument();
    expect(within(row).getByText("2 warnings")).toBeVisible();
    await user.click(within(row).getByRole("button", { name: "2 warnings for harbor.example" }));

    const dialog = await screen.findByRole("dialog", { name: "Warnings for harbor.example" });
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Skipped /menu.pdf", "the page limit was reached"]);
  });

  it("adds a website, which starts out waiting", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(await screen.findByRole("button", { name: "Add website" }));
    const dialog = await screen.findByRole("dialog", { name: "Add website" });
    await user.type(within(dialog).getByLabelText("Website address"), "https://harbor.example");
    await user.click(within(dialog).getByRole("button", { name: "Add website" }));

    const row = await findRow("harbor.example");
    expect(within(row).getByText("Waiting")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("Website added")).toBeVisible();
    expect(sent(requests, "POST").map((request) => request.body)).toEqual([
      { type: "website", url: "https://harbor.example" },
    ]);
  });

  it("sends a website only once, and only with an http or https address", async () => {
    const { requests, server } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add website" }));
    const dialog = await screen.findByRole("dialog", { name: "Add website" });
    const address = within(dialog).getByLabelText("Website address");
    const submit = within(dialog).getByRole("button", { name: "Add website" });

    await user.type(address, "harbor.example");
    await user.click(submit);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter an address that starts with http:// or https://",
    );
    expect(sent(requests, "POST")).toEqual([]);

    const { release } = holdAnswer(server, "post", SOURCES);
    await user.clear(address);
    await user.type(address, "https://harbor.example");
    await user.click(submit);
    await waitFor(() => expect(submit).toBeDisabled());
    fireEvent.submit(submit.closest("form")!);
    release();

    await findRow("harbor.example");
    expect(sent(requests, "POST")).toHaveLength(1);
  });

  it("keeps the website dialog open with the server's message after a refusal", async () => {
    const { failNext } = createFakeServer();
    failNext("POST", SOURCES, 400, "REQUEST_INVALID", "This website is already a source");
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add website" }));
    const dialog = await screen.findByRole("dialog", { name: "Add website" });
    const address = within(dialog).getByLabelText("Website address");
    await user.type(address, "https://harbor.example");
    await user.click(within(dialog).getByRole("button", { name: "Add website" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This website is already a source");
    expect(address).toHaveValue("https://harbor.example");
  });

  it("adds a text through its dialog", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(await screen.findByRole("button", { name: "Add text" }));
    const dialog = await screen.findByRole("dialog", { name: "Add text" });
    await user.type(within(dialog).getByLabelText("Title"), "Opening hours");
    await user.type(within(dialog).getByLabelText("Text"), "Open on Sundays.");
    await user.click(within(dialog).getByRole("button", { name: "Add text" }));

    expect(cells(await findRow("Opening hours")).slice(1, 3)).toEqual(["Text", "Ready"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("Text added")).toBeVisible();
    expect(sent(requests, "POST").map((request) => request.body)).toEqual([
      { type: "text", name: "Opening hours", text: "Open on Sundays." },
    ]);
  });

  it("does not send a text without a title, or one that is too long", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add text" }));
    const dialog = await screen.findByRole("dialog", { name: "Add text" });
    const text = within(dialog).getByLabelText("Text");

    // Typing 30,001 characters one by one would take too long.
    fireEvent.change(text, { target: { value: "a".repeat(30_001) } });
    await user.click(within(dialog).getByRole("button", { name: "Add text" }));

    await waitFor(() =>
      expect(
        within(dialog)
          .getAllByRole("alert")
          .map((alert) => alert.textContent),
      ).toEqual(["Enter a title", "The text can be at most 30,000 characters"]),
    );
    expect(sent(requests, "POST")).toEqual([]);
    expect(text).toHaveValue("a".repeat(30_001));
  });

  it("edits a text, and keeps the dialog open with the server's message after a refusal", async () => {
    const { requests, failNext } = createFakeServer({ sources: [makeSource()] });
    failNext("PUT", `${SOURCES}/source_1`, 400, "REQUEST_INVALID", "text: Add some text besides the headings");
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(within(await findRow("Price list")).getByRole("button", { name: "Edit Price list" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Price list" });
    const title = await within(dialog).findByLabelText("Title");
    const text = within(dialog).getByLabelText("Text");
    expect(title).toHaveValue("Price list");
    expect(text).toHaveValue("A cleaning costs 90 dollars.");
    await user.type(title, " 2027");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("text: Add some text besides the headings");
    expect(title).toHaveValue("Price list 2027");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await findRow("Price list 2027");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("Text updated")).toBeVisible();
    expect(sent(requests, "PUT").at(-1)?.body).toEqual({
      name: "Price list 2027",
      text: "A cleaning costs 90 dollars.",
    });
  });

  it("shows the form of an edit only once the text has loaded", async () => {
    const { server, requests } = createFakeServer({ sources: [makeSource()] });
    const { release } = holdAnswer(server, "get", `${SOURCES}/source_1`);
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(within(await findRow("Price list")).getByRole("button", { name: "Edit Price list" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Price list" });
    expect(within(dialog).getByText("Loading text...")).toBeVisible();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    release();

    expect(await within(dialog).findByLabelText("Text")).toHaveValue("A cleaning costs 90 dollars.");
    expect(within(dialog).getByLabelText("Title")).toHaveFocus();
    expect(within(dialog).queryByText("Loading text...")).not.toBeInTheDocument();
    expect(sent(requests, "GET").map((request) => request.path)).toEqual([SOURCES, `${SOURCES}/source_1`]);
  });

  it("says in the dialog why a text could not be loaded, and loads it when opened again", async () => {
    const { failNext } = createFakeServer({ sources: [makeSource()] });
    failNext("GET", `${SOURCES}/source_1`, 500, "SERVER_ERROR", "Internal server error");
    const { user } = renderAdmin({ route: "/knowledge" });
    const edit = within(await findRow("Price list")).getByRole("button", { name: "Edit Price list" });

    await user.click(edit);
    const dialog = await screen.findByRole("dialog", { name: "Edit Price list" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Internal server error");
    expect(within(dialog).queryByText("Loading text...")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await user.click(edit);
    expect(await screen.findByLabelText("Text")).toHaveValue("A cleaning costs 90 dollars.");
  });

  it("does not offer to edit a text that the answer leaves out", async () => {
    const { server } = createFakeServer({ sources: [makeSource()] });
    server.use(
      http.get(`${SOURCES}/source_1`, () => HttpResponse.json({ source: { ...makeSource(), text: undefined } })),
    );
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(within(await findRow("Price list")).getByRole("button", { name: "Edit Price list" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit Price list" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The server sent a response the Admin could not read.",
    );
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("starts an edit from what is stored, not from what was discarded", async () => {
    const { state } = createFakeServer({ sources: [makeSource()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const edit = within(await findRow("Price list")).getByRole("button", { name: "Edit Price list" });

    await user.click(edit);
    await user.type(await screen.findByLabelText("Title"), " draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // For example in another browser tab.
    state.sources = [makeSource({ text: "A cleaning costs 95 dollars." })];
    await user.click(edit);

    expect(await screen.findByLabelText("Title")).toHaveValue("Price list");
    expect(screen.getByLabelText("Text")).toHaveValue("A cleaning costs 95 dollars.");
  });

  it("asks before it deletes a source", async () => {
    const { requests } = createFakeServer({ sources: [makeSource()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = await findRow("Price list");

    await user.click(within(row).getByRole("button", { name: "Delete Price list" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Price list" });
    expect(dialog).toHaveAccessibleDescription("Delete this source? The assistant will stop using it.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(sent(requests, "DELETE")).toEqual([]);

    await user.click(within(row).getByRole("button", { name: "Delete Price list" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText(/Add your website or paste text/)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("Source deleted")).toBeVisible();
    expect(sent(requests, "DELETE").map((request) => request.path)).toEqual([`${SOURCES}/source_1`]);
  });

  it("closes the dialog after a delete even if the list cannot be loaded again", async () => {
    const { failNext } = createFakeServer({ sources: [makeSource()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(within(await findRow("Price list")).getByRole("button", { name: "Delete Price list" }));
    failNext("GET", SOURCES, 500, "SERVER_ERROR", "Internal server error");

    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("says in the dialog why a source could not be deleted", async () => {
    const { failNext } = createFakeServer({ sources: [makeSource()] });
    failNext("DELETE", `${SOURCES}/source_1`, 500, "SERVER_ERROR", "Internal server error");
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(within(await findRow("Price list")).getByRole("button", { name: "Delete Price list" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Price list" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Internal server error");
  });
});

describe("demo notice", () => {
  const notice =
    "The assistant is using your sources. Fill in your business details so it can also answer with your name, hours and contact details.";

  it("is shown while the demo business details are left out, and goes after they are saved", async () => {
    const { state } = createFakeServer({ demoLeftOut: true, sources: [makeSource()] });
    const { user } = renderAdmin({ route: "/knowledge" });

    expect(await screen.findByText(notice)).toBeVisible();

    state.demoLeftOut = false;
    await user.click(await screen.findByRole("button", { name: "Save Business Info" }));
    await waitFor(() => expect(screen.queryByText(notice)).not.toBeInTheDocument());
  });

  it("is not shown otherwise", async () => {
    createFakeServer({ sources: [makeSource()] });
    renderAdmin({ route: "/knowledge" });

    await findRow("Price list");
    await screen.findByRole("textbox", { name: "Business name" });
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });
});
