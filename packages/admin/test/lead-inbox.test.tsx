import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { advanceClockTo } from "./fake-clock.js";
import { createFakeServer, makeLead, makeMessage } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

const leadNames = () => screen.getAllByRole("rowheader").map((cell) => cell.textContent);

/** Newest first: "Visitor 21" is alone on the second page. */
const twentyOneLeads = Array.from({ length: 21 }, (_, index) =>
  makeLead({
    id: `lead_${index + 1}`,
    name: `Visitor ${index + 1}`,
    createdAt: new Date(Date.UTC(2026, 0, 31 - index)).toISOString(),
  }),
);

describe("the lead table", () => {
  it("shows each lead's name, company, phone and email under the column headings", async () => {
    createFakeServer({
      leads: [
        makeLead({
          id: "lead_1",
          name: "Ada Park",
          company: "Park Studio",
          phone: "+1-555-0101",
          email: "ada@a.example",
        }),
        makeLead({ id: "lead_2", name: "Ben Ortiz", phone: undefined, email: "ben@b.example" }),
      ],
    });
    renderAdmin();

    const ada = within(await screen.findByRole("row", { name: /Ada Park/ }));
    expect(ada.getByText("Park Studio")).toBeVisible();
    expect(ada.getByText("+1-555-0101")).toBeVisible();
    expect(ada.getByText("ada@a.example")).toBeVisible();
    const ben = within(screen.getByRole("row", { name: /Ben Ortiz/ }));
    expect(ben.getByText("ben@b.example")).toBeVisible();
    expect(ben.getByText("-")).toBeVisible();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Name",
      "Phone",
      "Email",
      "Created",
      "Status",
      "Conversation",
    ]);
    expect(screen.getByText("2 total leads")).toBeVisible();
  });

  it("starts with the newest lead and sorts by name when the Name heading is clicked", async () => {
    createFakeServer({
      leads: [
        makeLead({ id: "lead_1", name: "Ben", createdAt: "2026-01-01T09:00:00.000Z" }),
        makeLead({ id: "lead_2", name: "Cleo", createdAt: "2026-01-03T09:00:00.000Z" }),
        makeLead({ id: "lead_3", name: "Ada", createdAt: "2026-01-02T09:00:00.000Z" }),
      ],
    });
    const { user } = renderAdmin();
    await screen.findByText("Ada");
    expect(leadNames()).toEqual(["Cleo", "Ada", "Ben"]);

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(leadNames()).toEqual(["Ada", "Ben", "Cleo"]);

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(leadNames()).toEqual(["Cleo", "Ben", "Ada"]);
  });

  it("loads the second page when there are 21 leads", async () => {
    const { requests } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("Visitor 1");
    expect(leadNames()).toHaveLength(20);

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("Visitor 21")).toBeVisible();
    expect(leadNames()).toEqual(["Visitor 21"]);
    expect(requests).toContainEqual({
      method: "GET",
      path: "/api/admin/leads",
      query: { page: "2", limit: "20" },
      body: undefined,
    });
  });

  it("stays on the second page when Refresh Leads is clicked there", async () => {
    const { state } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Visitor 21");
    state.leads = [
      ...state.leads,
      makeLead({ id: "lead_22", name: "Visitor 22", createdAt: "2025-12-01T09:00:00.000Z" }),
    ];

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Visitor 22")).toBeVisible();
    expect(leadNames()).toEqual(["Visitor 21", "Visitor 22"]);
  });

  it("shows the server's message when the first load fails", async () => {
    const { failNext } = createFakeServer();
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    renderAdmin();

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
  });

  it("shows an error, not an empty inbox, when the answer is a web page", async () => {
    const { server } = createFakeServer({ leads: [makeLead()] });
    server.use(http.get("/api/admin/leads", () => HttpResponse.html("<html><body>Proxy sign-in</body></html>")));
    renderAdmin();

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
  });

  it("saves a new status and says so", async () => {
    const { requests } = createFakeServer({ leads: [makeLead({ id: "lead_7", name: "Ada Park", status: "new" })] });
    const { user } = renderAdmin();
    const row = within(await screen.findByRole("row", { name: /Ada Park/ }));

    await user.click(row.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));

    expect(await screen.findByText("Lead status updated")).toBeVisible();
    expect(row.getByRole("combobox")).toHaveTextContent("Contacted");
    expect(requests).toContainEqual({
      method: "PATCH",
      path: "/api/admin/leads/lead_7/status",
      query: {},
      body: { status: "contacted" },
    });
  });

  it("shows the server's message and keeps the old status when the change is not saved", async () => {
    const { failNext } = createFakeServer({ leads: [makeLead({ id: "lead_7", name: "Ada Park", status: "new" })] });
    const { user } = renderAdmin();
    const row = within(await screen.findByRole("row", { name: /Ada Park/ }));
    failNext("PATCH", "/api/admin/leads/lead_7/status", 404, "NOT_FOUND", "Lead not found");

    await user.click(row.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));

    expect(await screen.findByText("Lead not found")).toBeVisible();
    expect(row.getByRole("combobox")).toHaveTextContent("New");
    expect(screen.queryByText("Lead status updated")).not.toBeInTheDocument();
  });

  it("loads new leads when Refresh Leads is clicked", async () => {
    const { state } = createFakeServer({ leads: [makeLead({ id: "lead_1", name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    state.leads.push(makeLead({ id: "lead_2", name: "Ben Ortiz" }));

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Ben Ortiz")).toBeVisible();
    expect(screen.getByText("Leads refreshed")).toBeVisible();
  });

  it("points to the install code when there are no leads", async () => {
    createFakeServer({ leads: [] });
    const { user } = renderAdmin();

    expect(await screen.findByText("Your lead inbox is empty")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Install the widget" }));

    expect(await screen.findByRole("heading", { name: "Install widget" })).toBeVisible();
  });

  it.todo("does not say the inbox is empty while leads are loading or after loading failed");
  it.todo("removes an error message once the next request succeeds");
  it.todo("names the status control of each lead for screen readers");
});

describe("a lead's conversation", () => {
  const lead = makeLead({ name: "Ada Park", conversationId: "conversation_9" });

  it("opens in a dialog and closes again", async () => {
    createFakeServer({
      leads: [lead],
      messages: {
        conversation_9: [
          makeMessage({ role: "user", content: "Do you have time on Friday?" }),
          makeMessage({ role: "assistant", content: "Yes, at 3pm.", createdAt: "2026-01-02T09:00:05.000Z" }),
        ],
      },
    });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Conversation conversation_9" }));
    expect(await dialog.findByText("Do you have time on Friday?")).toBeVisible();
    expect(dialog.getByText("Yes, at 3pm.")).toBeVisible();

    await user.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows who said each message", async () => {
    createFakeServer({
      leads: [lead],
      messages: {
        conversation_9: [
          makeMessage({ role: "user", content: "Do you have time on Friday?" }),
          makeMessage({ role: "assistant", content: "Yes, at 3pm." }),
        ],
      },
    });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("Yes, at 3pm.");

    expect(screen.getByRole("dialog")).toHaveTextContent(
      /user\s*Do you have time on Friday\?.*assistant\s*Yes, at 3pm\./,
    );
  });

  it("shows the server's message in the dialog when the messages cannot be loaded", async () => {
    const { failNext } = createFakeServer({ leads: [lead] });
    const { user } = renderAdmin();
    failNext(
      "GET",
      "/api/admin/conversations/conversation_9/messages",
      500,
      "SERVER_ERROR",
      "The database is unavailable",
    );

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));

    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("The database is unavailable")).toBeVisible();
  });

  it("says so when the conversation has no messages", async () => {
    createFakeServer({ leads: [lead] });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));

    expect(await screen.findByText("No conversation messages yet.")).toBeVisible();
  });

  it("cannot be opened once it has been deleted", async () => {
    createFakeServer({ leads: [makeLead({ conversationId: null })] });
    renderAdmin();

    expect(await screen.findByRole("button", { name: "Show conversation" })).toBeDisabled();
  });

  it("shows all messages of a conversation longer than 100", async () => {
    const messages = Array.from({ length: 101 }, (_, index) => makeMessage({ content: `Message ${index + 1}` }));
    createFakeServer({ leads: [lead], messages: { conversation_9: messages } });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));

    expect(await screen.findByText("Message 101")).toBeVisible();
    expect(screen.getAllByText(/^Message \d+$/)).toHaveLength(101);
  });

  it("asks for new messages every 2 seconds while open, and stops once closed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests } = createFakeServer({
      leads: [lead],
      messages: { conversation_9: [makeMessage({ content: "First message" })] },
    });
    const { user } = renderAdmin();
    const showConversation = await screen.findByRole("button", { name: "Show conversation" });
    const loads = () => requests.filter((request) => request.path.endsWith("/conversation_9/messages"));

    const beforeOpening = Date.now();
    await user.click(showConversation);
    const afterOpening = Date.now();
    await screen.findByText("First message");
    state.messages.conversation_9?.push(makeMessage({ content: "Second message" }));

    await advanceClockTo(beforeOpening + 1_950);
    expect(loads()).toHaveLength(1);
    await advanceClockTo(afterOpening + 2_000);
    await waitFor(() => expect(loads()).toHaveLength(2), { timeout: 100 });
    expect(await screen.findByText("Second message")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Close" }));
    const countBefore = requests.length;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(requests).toHaveLength(countBefore);
  });

  it.todo("requests only the last page and later ones when polling a conversation longer than 100 messages");
  it.todo("stays closed when a request for its messages finishes after it was closed");
  it.todo("closes when Escape is pressed");
});
