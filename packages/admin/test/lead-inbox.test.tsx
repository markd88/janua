import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { advanceClockTo } from "./fake-clock.js";
import { createFakeServer, makeLead, makeMessage } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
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

  it("does not say the inbox is empty while leads are loading or after loading failed", async () => {
    const { server, requests, failNext } = createFakeServer();
    const { release } = holdAnswer(server, "get", "/api/admin/leads");
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    renderAdmin();

    try {
      expect(await screen.findByRole("button", { name: "Refresh Leads" })).toBeVisible();
      expect(requests.some((request) => request.path === "/api/admin/leads")).toBe(false);
      expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
  });

  it("says that the leads are loading, but not after loading has failed", async () => {
    const { server, failNext } = createFakeServer({ leads: [makeLead()] });
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");
    renderAdmin();

    try {
      expect(await screen.findByText("Loading leads...")).toBeVisible();
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.queryByText("Loading leads...")).not.toBeInTheDocument();
  });

  it("says what to do when the server cannot be reached, and loads the leads once it can", async () => {
    const { server } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    server.use(http.get("/api/admin/leads", () => HttpResponse.error(), { once: true }));
    const { user } = renderAdmin();

    expect(await screen.findByText("Could not reach the server. Check your connection and try again.")).toBeVisible();
    expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Ada Park")).toBeVisible();
  });

  it("removes an error message once the next request succeeds", async () => {
    const { failNext } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    await screen.findByText("The database is unavailable");

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Ada Park")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("The database is unavailable")).not.toBeInTheDocument());
  });

  it("keeps the leads on screen when refreshing them fails", async () => {
    const { failNext } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.getByText("Ada Park")).toBeVisible();
    expect(screen.queryByText("Leads refreshed")).not.toBeInTheDocument();
  });

  it("keeps the leads, their order and their page when another page cannot be loaded, and can try again", async () => {
    const { failNext } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("Visitor 1");
    await user.click(screen.getByRole("button", { name: "Name" }));
    const namesBefore = leadNames();
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(leadNames()).toEqual(namesBefore);
    expect(screen.getByText("1–20 of 21")).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("21–21 of 21")).toBeVisible();
    expect(leadNames()).toEqual(["Visitor 21"]);
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    await waitFor(() => expect(screen.queryByText("The database is unavailable")).not.toBeInTheDocument());
  });

  it("refreshes and changes the page on screen after another page could not be loaded", async () => {
    const { state, failNext } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("Visitor 1");
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    await screen.findByText("The database is unavailable");

    await user.click(screen.getByRole("combobox", { name: "Status of Visitor 1" }));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));
    await screen.findByText("Lead status updated");
    expect(screen.getByRole("combobox", { name: "Status of Visitor 1" })).toHaveTextContent("Contacted");

    state.leads = state.leads.map((lead) => (lead.id === "lead_2" ? { ...lead, name: "Renamed" } : lead));
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Renamed")).toBeVisible();
    expect(screen.getByText("1–20 of 21")).toBeVisible();
  });

  it("shows the page asked for last when an earlier one arrives after it", async () => {
    const leads = Array.from({ length: 41 }, (_, index) =>
      makeLead({
        id: `lead_${index + 1}`,
        name: `Visitor ${index + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, 41 - index)).toISOString(),
      }),
    );
    const { server } = createFakeServer({ leads });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("21–40 of 41");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    try {
      await user.click(screen.getByRole("button", { name: "Go to previous page" }));
      expect(await screen.findByText("1–20 of 41")).toBeVisible();
    } finally {
      release();
    }

    // Long enough for the third page to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText("1–20 of 41")).toBeVisible();
  });

  it("loads the leads again when the merchant comes back to the page", async () => {
    const { state } = createFakeServer({ leads: [makeLead({ id: "lead_1", name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    await user.click(screen.getByRole("link", { name: "Website Widget" }));
    await screen.findByRole("heading", { name: "Install widget" });
    state.leads = [...state.leads, makeLead({ id: "lead_2", name: "Ben Ortiz" })];

    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));

    expect(await screen.findByText("Ben Ortiz")).toBeVisible();
  });

  it("requests each page once when it is opened", async () => {
    const { requests } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Visitor 21");
    // Long enough for a second request to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const pages = requests.filter((request) => request.path === "/api/admin/leads").map(({ query }) => query.page);
    expect(pages).toEqual(["1", "2"]);
  });

  it("keeps the leads and shows an error when the answer to a refresh is empty", async () => {
    const { server } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    server.use(http.get("/api/admin/leads", () => new HttpResponse(null, { status: 200 })));

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByText("Ada Park")).toBeVisible();
    expect(screen.queryByText("Leads refreshed")).not.toBeInTheDocument();
  });

  it.each([
    ["is null", null],
    ["is a text", "Welcome"],
    ["is a list", []],
    ["has no list", {}],
    ["has a list of another shape", { items: "none", pagination: { page: 1, limit: 20, total: 0 } }],
    ["does not say which page it is", { items: [] }],
  ])("shows an error, and keeps working, when a successful answer %s", async (_name, body) => {
    const { server } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    server.use(http.get("/api/admin/leads", () => HttpResponse.json(body), { once: true }));
    const { user } = renderAdmin();

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Ada Park")).toBeVisible();
  });

  it("shows a change on the next page although that page was requested before the change", async () => {
    const { server, state } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("Visitor 1");
    const oldPage = { items: [twentyOneLeads[20]], pagination: { page: 2, limit: 20, total: 21 } };
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    server.use(http.get("/api/admin/leads", () => isReleased.then(() => HttpResponse.json(oldPage)), { once: true }));
    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    try {
      state.leads = state.leads.map((lead) => (lead.id === "lead_21" ? { ...lead, name: "Renamed" } : lead));
      // Saving a status makes every page of the list out of date.
      await user.click(screen.getByRole("combobox", { name: "Status of Visitor 1" }));
      await user.click(await screen.findByRole("option", { name: "Contacted" }));
      await screen.findByText("Lead status updated");
    } finally {
      release();
    }

    expect(await screen.findByText("Renamed")).toBeVisible();
    expect(screen.queryByText("Visitor 21")).not.toBeInTheDocument();
  });

  it("shows the last page there is when the one on screen no longer exists", async () => {
    const { state } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Visitor 21");
    state.leads = state.leads.slice(0, 20);

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("1–20 of 20")).toBeVisible();
    expect(leadNames()).toHaveLength(20);
    // The first page is now the one that is refreshed, also when there is a second one again.
    state.leads = twentyOneLeads;
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));
    expect(await screen.findByText("1–20 of 21")).toBeVisible();
  });

  it("shows the last page there is when the next one has gone", async () => {
    const { state } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("1–20 of 21");
    state.leads = state.leads.slice(0, 5);

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("1–5 of 5")).toBeVisible();
    expect(leadNames()).toHaveLength(5);
  });

  it("names the status control of each lead for screen readers", async () => {
    createFakeServer({
      leads: [
        makeLead({ id: "lead_1", name: "Ada Park", status: "not_interested" }),
        makeLead({ id: "lead_2", name: "Ben Ortiz", status: "new" }),
      ],
    });
    renderAdmin();

    expect(await screen.findByRole("combobox", { name: "Status of Ada Park" })).toHaveTextContent("Not interested");
    expect(screen.getByRole("combobox", { name: "Status of Ben Ortiz" })).toHaveTextContent("New");
  });

  it("shows the new status while it is being saved, and the old one again if that fails", async () => {
    const { server, failNext } = createFakeServer({ leads: [makeLead({ id: "lead_7", status: "new" })] });
    const { release } = holdAnswer(server, "patch", "/api/admin/leads/lead_7/status");
    failNext("PATCH", "/api/admin/leads/lead_7/status", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));
    try {
      await waitFor(() => expect(screen.getByRole("combobox")).toHaveTextContent("Contacted"));
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.getByRole("combobox")).toHaveTextContent("New");
  });

  it("keeps a new status when a list requested before the change arrives after it", async () => {
    const { server, state } = createFakeServer({ leads: [makeLead({ name: "Ada Park", status: "new" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    const oldList = { items: state.leads, pagination: { page: 1, limit: 20, total: 1 } };
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    server.use(http.get("/api/admin/leads", () => isReleased.then(() => HttpResponse.json(oldList)), { once: true }));
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    try {
      await user.click(screen.getByRole("combobox"));
      await user.click(await screen.findByRole("option", { name: "Contacted" }));
      // The list requested after the change, which also completes the refresh.
      await screen.findByText("Leads refreshed");
    } finally {
      release();
    }

    // Long enough for the old list to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("combobox")).toHaveTextContent("Contacted");
  });

  it("saves the status chosen last when it is changed twice in a row", async () => {
    const { server, state, requests } = createFakeServer({ leads: [makeLead({ id: "lead_7", status: "new" })] });
    // Only the first change is slow. The second must still not overtake it.
    const { release } = holdAnswer(server, "patch", "/api/admin/leads/lead_7/status");
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));
    try {
      await user.click(screen.getByRole("combobox"));
      await user.click(await screen.findByRole("option", { name: "Not interested" }));
      expect(screen.getByRole("combobox")).toHaveTextContent("Not interested");
      // Long enough for the second change to arrive.
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      release();
    }

    await waitFor(() => expect(state.leads[0]?.status).toBe("not_interested"));
    expect(requests.filter((request) => request.method === "PATCH").map((request) => request.body)).toEqual([
      { status: "contacted" },
      { status: "not_interested" },
    ]);
    expect(await screen.findByText("Lead status updated")).toBeVisible();
    expect(screen.getByRole("combobox")).toHaveTextContent("Not interested");
  });

  it("tells screen readers which column the leads are sorted by", async () => {
    createFakeServer({ leads: [makeLead()] });
    const { user } = renderAdmin();

    expect(await screen.findByRole("columnheader", { name: "Created" })).toHaveAttribute("aria-sort", "descending");
    await user.click(screen.getByRole("button", { name: "Name" }));

    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: "Created" })).not.toHaveAttribute("aria-sort");
  });

  it("says which leads are shown, and turns pages only as far as there are any", async () => {
    createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();

    expect(await screen.findByText("1–20 of 21")).toBeVisible();
    expect(screen.getByRole("button", { name: "Go to previous page" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("21–21 of 21")).toBeVisible();
    expect(screen.getByRole("button", { name: "Go to next page" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Go to previous page" }));

    expect(await screen.findByText("1–20 of 21")).toBeVisible();
    expect(leadNames()).toHaveLength(20);
  });

  it("keeps showing the current page until the next one has loaded", async () => {
    const { server } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    await screen.findByText("Visitor 1");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    try {
      expect(screen.getByText("Visitor 1")).toBeVisible();
    } finally {
      release();
    }

    expect(await screen.findByText("Visitor 21")).toBeVisible();
    expect(screen.queryByText("Visitor 1")).not.toBeInTheDocument();
  });
});

describe("a lead's conversation", () => {
  const lead = makeLead({ name: "Ada Park", conversationId: "conversation_9" });

  /** "Message <first>" to "Message <last>". */
  const makeMessages = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, index) => makeMessage({ content: `Message ${first + index}` }));
  const shownMessages = () => screen.getAllByText(/^Message \d+$/).map((message) => message.textContent);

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

  it.each([
    ["has no list", {}],
    ["has a list of another shape", { items: "none", pagination: { page: 1, limit: 100, total: 1 } }],
    ["does not say how many messages there are", { items: [] }],
  ])("shows an error in the dialog when a successful answer %s", async (_name, body) => {
    const { server } = createFakeServer({ leads: [lead] });
    server.use(http.get("/api/admin/conversations/conversation_9/messages", () => HttpResponse.json(body)));
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Show conversation" }));

    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(dialog.queryByText("No conversation messages yet.")).not.toBeInTheDocument();
  });

  it("does not show a mistake in the Admin's own code as a connection problem", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    createFakeServer({ leads: [lead], messages: { conversation_9: [makeMessage()] } });
    const { user } = renderAdmin();
    const showConversation = await screen.findByRole("button", { name: "Show conversation" });
    // Stands in for a mistake: the check of the answer uses it.
    const mistake = new TypeError("Cannot read properties of undefined");
    vi.spyOn(Number, "isInteger").mockImplementation(() => {
      throw mistake;
    });

    await user.click(showConversation);

    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Something went wrong in the Admin. Reload the page and try again.")).toBeVisible();
    expect(screen.queryByText(/Could not reach the server/)).not.toBeInTheDocument();
    expect(log).toHaveBeenCalledWith(mistake);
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

  it("requests only the last page and later ones when polling a conversation longer than 100 messages", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const messages = makeMessages(1, 200);
    const { state, requests } = createFakeServer({ leads: [lead], messages: { conversation_9: messages } });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("Message 200");
    const requestedPages = () =>
      requests
        .filter((request) => request.path.endsWith("/conversation_9/messages"))
        .map((request) => `${request.query.page} (${request.query.limit})`);
    expect(requestedPages()).toEqual(["1 (100)", "2 (100)"]);

    state.messages.conversation_9 = [...messages, ...makeMessages(201, 301)];
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await screen.findByText("Message 301")).toBeVisible();
    expect(requestedPages().slice(2)).toEqual(["2 (100)", "3 (100)", "4 (100)"]);
    expect(shownMessages()).toEqual(makeMessages(1, 301).map((message) => message.content));

    await vi.advanceTimersByTimeAsync(2_000);
    await waitFor(() => expect(requestedPages().slice(5)).toEqual(["4 (100)"]));
    expect(shownMessages()).toHaveLength(301);
  });

  it("keeps the messages and shows the error when asking for new ones fails, until it works again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, failNext } = createFakeServer({
      leads: [lead],
      messages: { conversation_9: [makeMessage({ content: "First message" })] },
    });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("First message");
    failNext("GET", "/api/admin/conversations/conversation_9/messages", 500, "SERVER_ERROR", "The database is down");

    await vi.advanceTimersByTimeAsync(2_000);

    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("The database is down")).toBeVisible();
    // Not in the error bar as well.
    expect(screen.getAllByText("The database is down")).toHaveLength(1);
    expect(dialog.getByText("First message")).toBeVisible();

    state.messages.conversation_9?.push(makeMessage({ content: "Second message" }));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await dialog.findByText("Second message")).toBeVisible();
    expect(dialog.queryByText("The database is down")).not.toBeInTheDocument();
  });

  it("keeps showing why the messages could not be loaded while it tries again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const path = "/api/admin/conversations/conversation_9/messages";
    const { server, failNext } = createFakeServer({ leads: [lead], messages: { conversation_9: [makeMessage()] } });
    failNext("GET", path, 500, "SERVER_ERROR", "The database is down");
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("The database is down");
    let isRetrying = false;
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(
        path,
        () => {
          isRetrying = true;
          return isReleased;
        },
        { once: true },
      ),
    );

    try {
      await vi.advanceTimersByTimeAsync(2_000);
      await waitFor(() => expect(isRetrying).toBe(true));
      expect(screen.getByText("The database is down")).toBeVisible();
      expect(screen.queryByText("Loading transcript...")).not.toBeInTheDocument();
    } finally {
      release();
    }

    expect(await screen.findByText("Can someone call me?")).toBeVisible();
    expect(screen.queryByText("The database is down")).not.toBeInTheDocument();
  });

  it("stays open when its lead leaves the table", async () => {
    const { server, state } = createFakeServer({ leads: [lead], messages: { conversation_9: [makeMessage()] } });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));
    try {
      await user.click(screen.getByRole("button", { name: "Show conversation" }));
      await screen.findByText("Can someone call me?");
      state.leads = [];
    } finally {
      release();
    }

    await waitFor(() => expect(screen.queryByText("Ada Park")).not.toBeInTheDocument());
    const dialog = within(screen.getByRole("dialog", { name: "Conversation conversation_9" }));
    expect(dialog.getByText("Can someone call me?")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not ask for new messages while the browser tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests } = createFakeServer({
      leads: [lead],
      messages: { conversation_9: [makeMessage({ content: "First message" })] },
    });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("First message");

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const countBefore = requests.length;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(requests).toHaveLength(countBefore);

    visibility.mockReturnValue("visible");
    state.messages.conversation_9?.push(makeMessage({ content: "Second message" }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await screen.findByText("Second message")).toBeVisible();
  });

  it("loads the whole conversation again when it is opened again", async () => {
    const { state, server } = createFakeServer({
      leads: [lead],
      messages: { conversation_9: [makeMessage({ content: "First message" })] },
    });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("First message");
    await user.click(screen.getByRole("button", { name: "Close" }));
    state.messages.conversation_9 = [makeMessage({ content: "Another message" })];
    const { release } = holdAnswer(server, "get", "/api/admin/conversations/conversation_9/messages");

    await user.click(screen.getByRole("button", { name: "Show conversation" }));
    try {
      expect(await screen.findByText("Loading transcript...")).toBeVisible();
      expect(screen.queryByText("First message")).not.toBeInTheDocument();
    } finally {
      release();
    }

    expect(await screen.findByText("Another message")).toBeVisible();
  });

  it("stays closed when a request for its messages finishes after it was closed", async () => {
    const { server } = createFakeServer({ leads: [lead], messages: { conversation_9: [makeMessage()] } });
    const { release } = holdAnswer(server, "get", "/api/admin/conversations/conversation_9/messages");
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    try {
      await screen.findByText("Loading transcript...");
      await user.click(screen.getByRole("button", { name: "Close" }));
    } finally {
      release();
    }

    // Long enough for the answer to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Can someone call me?")).not.toBeInTheDocument();
  });

  it("closes when Escape is pressed", async () => {
    createFakeServer({ leads: [lead] });
    const { user } = renderAdmin();
    const showConversation = await screen.findByRole("button", { name: "Show conversation" });
    await user.click(showConversation);
    await screen.findByRole("dialog");

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // So that a keyboard user goes on from the same lead.
    await waitFor(() => expect(showConversation).toHaveFocus());
  });
});
