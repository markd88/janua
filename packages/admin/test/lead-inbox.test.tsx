import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { advanceClockTo } from "./fake-clock.js";
import { createFakeServer, makeLead, makeMessage, type RecordedRequest } from "./fake-server.js";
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
    expect(screen.getByText("2 leads")).toBeVisible();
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
    await waitFor(() => expect(leadNames()).toEqual(["Ada", "Ben", "Cleo"]));

    await user.click(screen.getByRole("button", { name: "Name" }));
    await waitFor(() => expect(leadNames()).toEqual(["Cleo", "Ben", "Ada"]));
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
      query: { page: "2", limit: "20", sort: "created_at", order: "desc" },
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
    // With "contact me", a default trigger word, the form comes also when no model judges the message.
    expect(screen.getByText(/test with a message like 'Please contact me'/)).toBeVisible();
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
    // The last by name, so not on the first page.
    await waitFor(() => expect(leadNames()).not.toContain("Visitor 9"));
    const namesBefore = leadNames();
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(leadNames()).toEqual(namesBefore);
    expect(screen.getByText("1–20 of 21")).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("21–21 of 21")).toBeVisible();
    expect(leadNames()).toEqual(["Visitor 9"]);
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

    await user.click(screen.getByRole("link", { name: /^Lead Inbox/ }));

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
    const { user, address } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Visitor 21");
    state.leads = state.leads.slice(0, 20);

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("1–20 of 20")).toBeVisible();
    expect(leadNames()).toHaveLength(20);
    await waitFor(() => expect(address()).toBe("/leads"));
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

describe("finding leads", () => {
  const leads = [
    makeLead({
      id: "lead_1",
      name: "Ada Park",
      email: "ada@a.example",
      status: "new",
      createdAt: "2026-01-04T09:00:00.000Z",
    }),
    makeLead({
      id: "lead_2",
      name: "Ben Ortiz",
      email: "ben@b.example",
      status: "new",
      createdAt: "2026-01-03T09:00:00.000Z",
    }),
    makeLead({
      id: "lead_3",
      name: "Cleo Moss",
      email: "cleo@c.example",
      status: "contacted",
      createdAt: "2026-01-02T09:00:00.000Z",
    }),
  ];
  const search = () => screen.getByRole("textbox", { name: "Search leads" });
  const listQueries = (requests: RecordedRequest[]) =>
    requests.filter(({ path }) => path === "/api/admin/leads").map(({ query }) => query);

  it("shows how many leads each status has, and only those of the one that is clicked", async () => {
    const { requests } = createFakeServer({ leads });
    const { user } = renderAdmin();

    expect(await screen.findByRole("button", { name: "All 3" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "New 2" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Contacted 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Not interested 0" })).toBeVisible();
    expect(await screen.findByText("3 leads")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Contacted 1" }));

    expect(await screen.findByText("1 lead")).toBeVisible();
    expect(leadNames()).toEqual(["Cleo Moss"]);
    expect(screen.getByRole("button", { name: "Contacted 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All 3" })).toHaveAttribute("aria-pressed", "false");
    expect(listQueries(requests).at(-1)).toMatchObject({ status: "contacted", page: "1" });
  });

  it("keeps the filters without numbers when the counts cannot be loaded, and says why", async () => {
    const { failNext } = createFakeServer({ leads });
    failNext("GET", "/api/admin/leads/counts", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "New" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));
    expect(await screen.findByRole("button", { name: "New 2" })).toBeVisible();
  });

  it("does not show numbers from an answer that has none", async () => {
    const { server } = createFakeServer({ leads });
    server.use(http.get("/api/admin/leads/counts", () => HttpResponse.json({ total: 3 })));
    renderAdmin();

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByRole("button", { name: "All" })).toBeVisible();
  });

  it("searches once, 300 ms after the last letter, and goes back to the first page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { requests } = createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin({ route: "/leads?page=2" });
    await screen.findByText("Visitor 21");
    const countBefore = listQueries(requests).length;

    await user.type(search(), "  visitor");
    await vi.advanceTimersByTimeAsync(200);
    const beforeLastLetters = Date.now();
    await user.type(search(), " 1 ");
    const afterLastLetters = Date.now();
    await advanceClockTo(beforeLastLetters + 280);
    expect(listQueries(requests)).toHaveLength(countBefore);
    await advanceClockTo(afterLastLetters + 300);

    // Visitor 1 and 10 to 19.
    expect(await screen.findByText("11 leads")).toBeVisible();
    expect(search()).toHaveValue("  visitor 1 ");
    expect(address()).toBe("/leads?q=visitor+1");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(listQueries(requests).slice(countBefore)).toEqual([
      { q: "visitor 1", page: "1", limit: "20", sort: "created_at", order: "desc" },
    ]);
  });

  it("does not send a search of only spaces", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { requests } = createFakeServer({ leads });
    const { user, address } = renderAdmin();
    await screen.findByText("Ada Park");

    await user.type(search(), "   ");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(listQueries(requests)).toHaveLength(1);
    expect(address()).toBe("/leads");
  });

  it("searches for pasted text with a tab in it, which the server would refuse", async () => {
    const { requests } = createFakeServer({ leads });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");

    await user.click(search());
    await user.paste("Ada\tPark");

    expect(await screen.findByText("1 lead")).toBeVisible();
    expect(listQueries(requests).at(-1)).toMatchObject({ q: "Ada Park" });
  });

  it("clears the search with a button that is there only while the field holds text", async () => {
    createFakeServer({ leads });
    const { user, address } = renderAdmin();
    await screen.findByText("Ada Park");
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
    await user.type(search(), "ada");
    expect(await screen.findByText("1 lead")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
    expect(await screen.findByText("3 leads")).toBeVisible();
    expect(address()).toBe("/leads");
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
  });

  it("keeps the search when a status is clicked before it was sent", async () => {
    createFakeServer({ leads });
    const { user, address } = renderAdmin();
    await screen.findByText("Ada Park");

    await user.type(search(), "ada");
    await user.click(screen.getByRole("button", { name: /^New/ }));

    await waitFor(() => expect(address()).toBe("/leads?status=new&q=ada"));
    expect(await screen.findByText("1 lead")).toBeVisible();
  });

  it("has the server sort by name, status and date, and not by the other columns", async () => {
    const { requests } = createFakeServer({ leads });
    const { user, address } = renderAdmin({ route: "/leads?page=1" });
    await screen.findByText("Ada Park");
    expect(screen.queryByRole("button", { name: "Phone" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Email" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Status" }));
    await waitFor(() => expect(leadNames()).toEqual(["Cleo Moss", "Ada Park", "Ben Ortiz"]));
    expect(listQueries(requests).at(-1)).toMatchObject({ sort: "status", order: "asc", page: "1" });
    expect(address()).toBe("/leads?sort=status&order=asc");

    await user.click(screen.getByRole("button", { name: "Name" }));
    await user.click(screen.getByRole("button", { name: "Name" }));
    await waitFor(() => expect(leadNames()).toEqual(["Cleo Moss", "Ben Ortiz", "Ada Park"]));
    expect(listQueries(requests).at(-1)).toMatchObject({ sort: "name", order: "desc" });

    await user.click(screen.getByRole("button", { name: "Created" }));
    await waitFor(() => expect(leadNames()).toEqual(["Cleo Moss", "Ben Ortiz", "Ada Park"]));
    expect(listQueries(requests).at(-1)).toMatchObject({ sort: "created_at", order: "asc" });
  });

  it("goes back to the first page when the leads are filtered or sorted", async () => {
    createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin({ route: "/leads?page=2" });
    await screen.findByText("21–21 of 21");

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(await screen.findByText("1–20 of 21")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    await screen.findByText("21–21 of 21");
    await user.click(screen.getByRole("button", { name: "New 21" }));

    expect(await screen.findByText("1–20 of 21")).toBeVisible();
    expect(address()).toBe("/leads?status=new&sort=name&order=asc");
  });

  it("keeps the filter, search, order and page when the browser reloads", async () => {
    const { requests } = createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "New 21" }));
    await user.type(search(), "visitor");
    await waitFor(() => expect(address()).toContain("q=visitor"));
    await user.click(screen.getByRole("button", { name: "Name" }));
    await waitFor(() => expect(leadNames()).not.toContain("Visitor 9"));
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    await screen.findByText("21–21 of 21");
    const route = address();
    expect(route).toBe("/leads?status=new&q=visitor&sort=name&order=asc&page=2");

    cleanup();
    requests.length = 0;
    renderAdmin({ route });

    expect(await screen.findByText("21–21 of 21")).toBeVisible();
    expect(leadNames()).toEqual(["Visitor 9"]);
    expect(search()).toHaveValue("visitor");
    expect(screen.getByRole("button", { name: "New 21" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(listQueries(requests)).toEqual([
      { status: "new", q: "visitor", sort: "name", order: "asc", page: "2", limit: "20" },
    ]);
  });

  it.each(["status=old&sort=phone&order=up&page=0", "page=-1&q=%20", "page=1.5&status=&q=", "page=two&sort=NAME"])(
    "shows the newest leads for an address with unknown values: %s",
    async (query) => {
      const { requests } = createFakeServer({ leads });
      renderAdmin({ route: `/leads?${query}` });

      expect(await screen.findByText("3 leads")).toBeVisible();
      expect(listQueries(requests)).toEqual([{ page: "1", limit: "20", sort: "created_at", order: "desc" }]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("shows the last page for an address with a page that does not exist", async () => {
    createFakeServer({ leads: twentyOneLeads });
    const { address } = renderAdmin({ route: "/leads?page=9" });

    expect(await screen.findByText("21–21 of 21")).toBeVisible();
    await waitFor(() => expect(address()).toBe("/leads?page=2"));
  });

  it("shows all leads again when Lead Inbox is clicked in the sidebar", async () => {
    createFakeServer({ leads });
    const { user } = renderAdmin({ route: "/leads?q=ada" });
    await screen.findByText("1 lead");

    await user.click(screen.getByRole("link", { name: /^Lead Inbox/ }));

    expect(await screen.findByText("3 leads")).toBeVisible();
    expect(search()).toHaveValue("");
  });

  it.each([
    ["status=not_interested", "No leads with the status “Not interested”"],
    ["q=zoe", "No leads match “zoe”"],
    ["status=contacted&q=ada", "No leads with the status “Contacted” match “ada”"],
  ])("says what found nothing for %s, and shows all leads on request", async (query, title) => {
    createFakeServer({ leads });
    const { user, address } = renderAdmin({ route: `/leads?${query}&sort=name` });

    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all leads" }));

    expect(await screen.findByText("3 leads")).toBeVisible();
    expect(search()).toHaveValue("");
    // The button has gone, and the focus must not go with it.
    expect(search()).toHaveFocus();
    expect(address()).toBe("/leads?sort=name");
  });

  it("does not call the inbox empty while all leads load after a filter that found nothing", async () => {
    const { server } = createFakeServer({ leads });
    const { user } = renderAdmin({ route: "/leads?status=not_interested" });
    await screen.findByRole("button", { name: "Show all leads" });
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "All 3" }));
    try {
      expect(await screen.findByText("Loading leads...")).toBeVisible();
      expect(screen.queryByText("Your lead inbox is empty")).not.toBeInTheDocument();
    } finally {
      release();
    }

    expect(await screen.findByText("Ada Park")).toBeVisible();
  });

  it("keeps the leads on screen while a filter loads, and shows only an error when that fails", async () => {
    const { server, failNext } = createFakeServer({ leads });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    failNext("GET", "/api/admin/leads", 500, "SERVER_ERROR", "The database is unavailable");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "Contacted 1" }));
    try {
      expect(screen.getByText("Ada Park")).toBeVisible();
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    // They do not have the status that was chosen.
    expect(screen.queryByText("Ada Park")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));
    expect(await screen.findByText("Cleo Moss")).toBeVisible();
  });

  it("turns no pages while a filter loads", async () => {
    const { server } = createFakeServer({ leads: twentyOneLeads });
    const { user } = renderAdmin();
    const next = await screen.findByRole("button", { name: "Go to next page" });
    expect(next).toBeEnabled();
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "New 21" }));
    try {
      await waitFor(() => expect(next).toBeDisabled());
    } finally {
      release();
    }

    await waitFor(() => expect(screen.getByRole("button", { name: "Go to next page" })).toBeEnabled());
  });

  it("stays on the first page of a new filter when a page of the old one arrives late", async () => {
    const { server } = createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin();
    await screen.findByText("1–20 of 21");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    try {
      await user.click(screen.getByRole("button", { name: "New 21" }));
      await waitFor(() => expect(address()).toBe("/leads?status=new"));
    } finally {
      release();
    }

    // Long enough for the page to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(address()).toBe("/leads?status=new");
    expect(screen.getByText("1–20 of 21")).toBeVisible();
  });

  it("does not come back to the leads when a page arrives after the merchant has left", async () => {
    const { server } = createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin();
    await screen.findByText("1–20 of 21");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    try {
      await user.click(screen.getByRole("link", { name: "Website Widget" }));
      await screen.findByRole("heading", { name: "Install widget" });
    } finally {
      release();
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(address()).toBe("/site");
  });

  it("asks the server again when a filter is chosen a second time", async () => {
    const { state } = createFakeServer({ leads });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Contacted 1" }));
    await screen.findByText("1 lead");
    await user.click(screen.getByRole("button", { name: "All 3" }));
    await screen.findByText("3 leads");
    state.leads = [...leads, makeLead({ id: "lead_4", name: "Dora Hill", status: "contacted" })];
    await vi.advanceTimersByTimeAsync(5_000);

    await user.click(screen.getByRole("button", { name: "Contacted 1" }));

    expect(await screen.findByText("Dora Hill")).toBeVisible();
  });

  it("updates the counts, and takes a lead off the list whose status no longer fits", async () => {
    createFakeServer({ leads });
    const { user } = renderAdmin({ route: "/leads?status=new" });

    await user.click(await screen.findByRole("combobox", { name: "Status of Ada Park" }));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));

    expect(await screen.findByRole("button", { name: "New 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Contacted 2" })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Lead Inbox, 1 new" })).toBeVisible();
    await waitFor(() => expect(leadNames()).toEqual(["Ben Ortiz"]));
    expect(screen.getByRole("heading", { name: "Lead Center" })).toHaveFocus();
  });

  it("offers the leads that the filter and the search show as a CSV file", async () => {
    createFakeServer({ leads });
    const { user } = renderAdmin();
    const link = await screen.findByRole("link", { name: "Export CSV" });
    expect(link).toHaveAttribute("href", "/api/admin/leads/export");
    expect(link).toHaveAttribute("download");

    await user.click(await screen.findByRole("button", { name: "New 2" }));
    await user.type(search(), "a&b");

    await waitFor(() => expect(link).toHaveAttribute("href", "/api/admin/leads/export?status=new&q=a%26b"));
  });
});

describe("a lead whose notification failed", () => {
  const reason = "Webhook delivery failed: HTTP 404";
  const failedLead = makeLead({
    id: "lead_7",
    name: "Ada Park",
    notificationStatus: "failed",
    lastNotifyError: reason,
  });

  it("says why, and can be sent again", async () => {
    const { requests } = createFakeServer({ leads: [failedLead], notificationKind: "slack" });
    const { user } = renderAdmin();

    expect(await screen.findByText("Notification failed")).toBeVisible();
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.queryByText("Janua will try again.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send again the notification about Ada Park" }));

    expect(await screen.findByText("Notification sent")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Notification failed")).not.toBeInTheDocument());
    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/admin/leads/lead_7/notify",
      query: {},
      body: undefined,
    });
  });

  it("shows the new reason when it fails again", async () => {
    createFakeServer({
      leads: [failedLead],
      notificationKind: "slack",
      deliveryError: "Webhook delivery failed: ETIMEDOUT",
    });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Send again the notification about Ada Park" }));

    expect(await screen.findByText("Webhook delivery failed: ETIMEDOUT")).toBeVisible();
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
    expect(screen.getByText("The notification failed again")).toBeVisible();
    expect(screen.queryByText("Notification sent")).not.toBeInTheDocument();
  });

  it("shows the server's message when notifications are no longer set up", async () => {
    createFakeServer({ leads: [failedLead], notificationKind: "none" });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Send again the notification about Ada Park" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Lead notifications are not set up");
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.getByRole("button", { name: "Send again the notification about Ada Park" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("is sent once when Send again is clicked twice", async () => {
    const { server, requests } = createFakeServer({ leads: [failedLead], notificationKind: "slack" });
    const { release } = holdAnswer(server, "post", "/api/admin/leads/lead_7/notify");
    const { user } = renderAdmin();

    await user.dblClick(await screen.findByRole("button", { name: "Send again the notification about Ada Park" }));
    release();

    expect(await screen.findByText("Notification sent")).toBeVisible();
    expect(requests.filter(({ path }) => path.endsWith("/notify"))).toHaveLength(1);
  });

  it("has a button that names it, when there are several", async () => {
    const other = makeLead({ id: "lead_8", name: "Ben Ortiz", notificationStatus: "failed" });
    const { requests } = createFakeServer({ leads: [failedLead, other], notificationKind: "slack" });
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Send again the notification about Ben Ortiz" }));

    expect(await screen.findByText("Notification sent")).toBeVisible();
    expect(requests.filter(({ method }) => method === "POST").map(({ path }) => path)).toEqual([
      "/api/admin/leads/lead_8/notify",
    ]);
  });

  it("moves the focus to the heading once it is sent, and leaves it on the button until then", async () => {
    const { state } = createFakeServer({
      leads: [failedLead],
      notificationKind: "slack",
      deliveryError: "Webhook delivery failed: ETIMEDOUT",
    });
    const { user } = renderAdmin();
    const button = await screen.findByRole("button", { name: "Send again the notification about Ada Park" });

    await user.click(button);
    expect(await screen.findByText("The notification failed again")).toBeVisible();
    expect(button).toHaveFocus();
    // A browser takes the focus off a disabled button. jsdom does not, so that would go unnoticed.
    expect(button).toBeEnabled();

    state.deliveryError = undefined;
    await user.click(button);
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Lead Center" })).toHaveFocus();
  });

  it("moves the focus to the heading when the button goes because Janua sends the lead itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onItsWay = makeLead({ id: "lead_8", name: "Ben Ortiz", notificationStatus: "pending" });
    const { state } = createFakeServer({ leads: [failedLead, onItsWay], notificationKind: "slack" });
    renderAdmin();
    const button = await screen.findByRole("button", { name: "Send again the notification about Ada Park" });
    button.focus();

    state.leads = [{ ...failedLead, notificationStatus: "pending" }];
    await vi.advanceTimersByTimeAsync(3_000);

    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(screen.getByText("Janua will try again.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Lead Center" })).toHaveFocus();
  });

  it.each(["sent", "not_configured", "pending"] as const)(
    "says nothing about a notification that is %s",
    async (status) => {
      createFakeServer({ leads: [makeLead({ name: "Ada Park", notificationStatus: status })] });
      renderAdmin();
      await screen.findByText("Ada Park");

      expect(screen.queryByText("Notification failed")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Send again/ })).not.toBeInTheDocument();
    },
  );
});

describe("a lead whose notification is on its way", () => {
  const pendingLead = makeLead({ id: "lead_7", name: "Ada Park", notificationStatus: "pending" });
  const reason = "Webhook delivery failed: HTTP 404";
  const listRequests = (requests: RecordedRequest[]) => requests.filter(({ path }) => path === "/api/admin/leads");

  it("is asked for every 3 seconds, until a failure shows without a reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests } = createFakeServer({ leads: [pendingLead], notificationKind: "slack" });
    renderAdmin();
    await screen.findByText("Ada Park");
    expect(screen.queryByText("Notification failed")).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(listRequests(requests)).toHaveLength(1);

    state.leads = [{ ...pendingLead, notificationStatus: "failed", lastNotifyError: reason }];
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await screen.findByText("Notification failed")).toBeVisible();
    expect(screen.getByText(reason)).toBeVisible();

    const asked = listRequests(requests).length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(listRequests(requests)).toHaveLength(asked);
  });

  it("says why the last attempt failed and that Janua will try again, until it is sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const retriedLead = { ...pendingLead, lastNotifyError: "Webhook delivery failed: HTTP 503" };
    const { state } = createFakeServer({ leads: [retriedLead], notificationKind: "slack" });
    renderAdmin();

    expect(await screen.findByText("Notification failed")).toBeVisible();
    expect(screen.getByText("Webhook delivery failed: HTTP 503")).toBeVisible();
    expect(screen.getByText("Janua will try again.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Send again/ })).not.toBeInTheDocument();

    state.leads = [{ ...pendingLead, notificationStatus: "sent" }];
    await vi.advanceTimersByTimeAsync(3_000);
    await waitFor(() => expect(screen.queryByText("Notification failed")).not.toBeInTheDocument());
  });

  it("does not take the error of a failed action away while it is asked for", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failedLead = makeLead({ id: "lead_8", name: "Ben Ortiz", notificationStatus: "failed" });
    const { requests, failNext } = createFakeServer({ leads: [pendingLead, failedLead], notificationKind: "slack" });
    failNext("POST", "/api/admin/leads/lead_8/notify", 500, "SERVER_ERROR", "Internal server error");
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Send again the notification about Ben Ortiz" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    const asked = listRequests(requests).length;

    await vi.advanceTimersByTimeAsync(7_000);

    expect(listRequests(requests).length).toBeGreaterThan(asked);
    expect(screen.getByRole("alert")).toHaveTextContent("Internal server error");
  });
});

describe("deleting a lead", () => {
  const leads = [
    makeLead({ id: "lead_1", name: "Ada Park", createdAt: "2026-01-04T09:00:00.000Z" }),
    makeLead({ id: "lead_2", name: "Ben Ortiz", createdAt: "2026-01-03T09:00:00.000Z" }),
  ];

  it("asks first, then deletes the lead and updates the counts", async () => {
    const { requests } = createFakeServer({ leads });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Delete lead Ada Park" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Delete lead" }));
    expect(dialog.getByText("Delete the lead from Ada Park? This cannot be undone.")).toBeVisible();
    expect(requests.some(({ method }) => method === "DELETE")).toBe(false);

    await user.click(dialog.getByRole("button", { name: "Delete lead" }));

    expect(await screen.findByText("Lead deleted")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(leadNames()).toEqual(["Ben Ortiz"]);
    expect(await screen.findByRole("button", { name: "All 1" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Lead Inbox, 1 new" })).toBeVisible();
    expect(requests.filter(({ method }) => method === "DELETE").map(({ path }) => path)).toEqual([
      "/api/admin/leads/lead_1",
    ]);
  });

  it.each([
    ["others stay", leads],
    ["it was the only one", leads.slice(0, 1)],
  ])("moves the focus to the heading once the lead has gone, when %s", async (_case, shown) => {
    const { server } = createFakeServer({ leads: shown });
    const { user } = renderAdmin();
    const deleteButton = await screen.findByRole("button", { name: "Delete lead Ada Park" });
    await user.click(deleteButton);
    const dialog = await screen.findByRole("dialog");
    const { release } = holdAnswer(server, "get", "/api/admin/leads");

    await user.click(within(dialog).getByRole("button", { name: "Delete lead" }));
    try {
      await waitFor(() => expect(deleteButton).toHaveFocus());
      // The list still shows the lead that has been deleted.
      await user.click(deleteButton);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally {
      release();
    }

    await waitFor(() => expect(deleteButton).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Lead Center" })).toHaveFocus();
  });

  it("keeps the lead when Cancel is clicked", async () => {
    const { requests } = createFakeServer({ leads });
    const { user } = renderAdmin();
    const deleteButton = await screen.findByRole("button", { name: "Delete lead Ada Park" });
    await user.click(deleteButton);

    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(leadNames()).toEqual(["Ada Park", "Ben Ortiz"]);
    expect(requests.some(({ method }) => method === "DELETE")).toBe(false);
    await waitFor(() => expect(deleteButton).toHaveFocus());
  });

  it("shows the server's message in the dialog when the lead is not deleted", async () => {
    const { failNext } = createFakeServer({ leads });
    failNext("DELETE", "/api/admin/leads/lead_1", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Delete lead Ada Park" }));
    const dialog = within(await screen.findByRole("dialog"));

    await user.click(dialog.getByRole("button", { name: "Delete lead" }));

    expect(await dialog.findByText("The database is unavailable")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(leadNames()).toEqual(["Ada Park", "Ben Ortiz"]);
  });

  it("goes to the previous page after the last lead of a page", async () => {
    createFakeServer({ leads: twentyOneLeads });
    const { user, address } = renderAdmin({ route: "/leads?page=2" });
    await user.click(await screen.findByRole("button", { name: "Delete lead Visitor 21" }));

    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete lead" }));

    expect(await screen.findByText("1–20 of 20")).toBeVisible();
    await waitFor(() => expect(address()).toBe("/leads"));
  });
});

describe("the Notifications dialog", () => {
  const PATH = "/api/admin/lead-notifications";
  const notSetUp = "Notifications are not set up. New leads are only in the Lead Inbox.";
  const address = (dialog: Awaited<ReturnType<typeof openDialog>>) =>
    dialog.getByRole("textbox", { name: "Webhook address" });
  const slackUrl = "https://hooks.slack.com/services/T000/B000/s3cret-marker";
  const savesOf = (requests: RecordedRequest[]) =>
    requests.filter(({ method, path }) => method === "PUT" && path === "/api/admin/lead-notifications");
  /** What TanStack Query holds, for a search in it. */
  const cachedStates = (client: QueryClient) =>
    JSON.stringify(
      [...client.getMutationCache().getAll(), ...client.getQueryCache().getAll()].map(({ state }) => state),
    );

  async function openDialog(user: UserEvent) {
    await user.click(await screen.findByRole("button", { name: "Notifications" }));
    return within(await screen.findByRole("dialog", { name: "Notifications" }));
  }

  it.each([
    ["slack", "New leads are sent to Slack.", "Test sent. Check the channel."],
    ["discord", "New leads are sent to Discord.", "Test sent. Check the channel."],
    ["webhook", "New leads are sent to your webhook.", "Test sent. Check your receiver."],
  ] as const)("says where leads are sent for %s, and sends a test", async (notificationKind, text, sent) => {
    const { requests } = createFakeServer({ notificationKind });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    expect(await dialog.findByText(text)).toBeVisible();

    await user.click(dialog.getByRole("button", { name: "Send a test" }));

    expect(await dialog.findByText(sent)).toBeVisible();
    expect(requests.filter(({ path }) => path === "/api/admin/lead-notifications/test")).toHaveLength(1);
    await user.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says how to set them up when they are not, and offers no test", async () => {
    createFakeServer({ notificationKind: "none" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);

    expect(await dialog.findByText(notSetUp)).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Send a test" })).not.toBeInTheDocument();
  });

  it("says why a test failed, until the next one", async () => {
    const { state } = createFakeServer({
      notificationKind: "slack",
      deliveryError: "Webhook delivery failed: HTTP 404",
    });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);

    await user.click(await dialog.findByRole("button", { name: "Send a test" }));
    expect(await dialog.findByText("The test failed: Webhook delivery failed: HTTP 404")).toBeVisible();

    state.deliveryError = undefined;
    await user.click(dialog.getByRole("button", { name: "Send a test" }));
    expect(await dialog.findByText("Test sent. Check the channel.")).toBeVisible();
    expect(dialog.queryByText(/The test failed/)).not.toBeInTheDocument();
  });

  it("says how to set notifications up when the test finds that they no longer are", async () => {
    const { state } = createFakeServer({ notificationKind: "slack" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await dialog.findByText("New leads are sent to Slack.");
    state.notificationKind = "none";

    await user.click(dialog.getByRole("button", { name: "Send a test" }));

    expect(await dialog.findByText(notSetUp)).toBeVisible();
    expect(dialog.queryByText("New leads are sent to Slack.")).not.toBeInTheDocument();
  });

  it.each([{}, { kind: "pigeon" }, { kind: "slack" }])(
    "shows an error when the answer is %j, which it cannot read",
    async (answer) => {
      const { server } = createFakeServer();
      server.use(http.get("/api/admin/lead-notifications", () => HttpResponse.json(answer)));
      const { user } = renderAdmin();
      const dialog = await openDialog(user);

      expect(await dialog.findByRole("alert")).toHaveTextContent(
        "The server sent a response the Admin could not read.",
      );
      expect(dialog.queryByText("Loading...")).not.toBeInTheDocument();
      expect(dialog.queryByRole("button", { name: "Send a test" })).not.toBeInTheDocument();
    },
  );

  it("shows the server's message when it cannot be loaded or the test is refused", async () => {
    const { failNext } = createFakeServer({ notificationKind: "slack" });
    failNext("GET", "/api/admin/lead-notifications", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    expect(await dialog.findByText("The database is unavailable")).toBeVisible();
    expect(dialog.queryByText("Loading...")).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Close" }));

    const reopened = await openDialog(user);
    failNext("POST", "/api/admin/lead-notifications/test", 429, "RATE_LIMITED", "Too many requests");
    await user.click(await reopened.findByRole("button", { name: "Send a test" }));

    expect(await reopened.findByText("Too many requests")).toBeVisible();
    expect(reopened.getByText("New leads are sent to Slack.")).toBeVisible();
  });

  it("sets the address, and can test it at once", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    expect(
      await dialog.findByText("Notifications are not set up. New leads are only in the Lead Inbox."),
    ).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    await user.type(address(dialog), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    expect(await dialog.findByText("New leads are sent to Slack.")).toBeVisible();
    expect(dialog.getByText("hooks.slack.com")).toBeVisible();
    expect(address(dialog)).toHaveValue("");
    expect(savesOf(requests).map(({ body }) => body)).toEqual([{ webhookUrl: slackUrl }]);
    await user.click(dialog.getByRole("button", { name: "Send a test" }));
    expect(await dialog.findByText("Test sent. Check the channel.")).toBeVisible();
  });

  it("asks again for the first steps once the address is saved", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    const questions = () => requests.filter(({ method, path }) => method === "GET" && path.endsWith("/setup-status"));
    await waitFor(() => expect(questions()).toHaveLength(1));

    await dialog.findByText(notSetUp);
    await user.type(address(dialog), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    await waitFor(() => expect(questions()).toHaveLength(2));
  });

  it("keeps the address nowhere once it is saved", async () => {
    const mount = vi.spyOn(QueryClient.prototype, "mount");
    createFakeServer();
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));
    await dialog.findByText("New leads are sent to Slack.");

    const client = mount.mock.contexts[0] as QueryClient;
    await waitFor(() => expect(cachedStates(client)).not.toContain("s3cret-marker"));
    expect(document.body.innerHTML).not.toContain("s3cret-marker");
  });

  it("says why an address is refused, and keeps what was typed", async () => {
    createFakeServer({ notificationKind: "slack", webhookHint: "hooks.slack.com" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);

    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), "hooks.example/lead");
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("Enter an address that starts with http:// or https://");
    expect(address(dialog)).toHaveValue("hooks.example/lead");
    expect(dialog.getByText("New leads are sent to Slack.")).toBeVisible();
  });

  it("removes the address after asking once more, and loads the leads again", async () => {
    const { state, requests } = createFakeServer({
      // Not a pending one, for which the page is asked for again and again anyway.
      leads: [makeLead({ name: "Ada Park", notificationStatus: "sent" })],
      notificationKind: "slack",
      webhookHint: "hooks.slack.com",
    });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);

    await user.click(await dialog.findByRole("button", { name: "Remove" }));
    expect(savesOf(requests)).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "Keep address" }));
    await user.click(dialog.getByRole("button", { name: "Remove" }));
    const loads = () => requests.filter(({ method, path }) => method === "GET" && path === "/api/admin/leads").length;
    const before = loads();
    await user.click(dialog.getByRole("button", { name: "Remove address" }));

    expect(await dialog.findByText(/^Notifications are not set up/)).toBeVisible();
    expect(savesOf(requests).map(({ body }) => body)).toEqual([{ webhookUrl: null }]);
    expect(state.notificationKind).toBe("none");
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
  });

  it("forgets the result of a test when the address changes", async () => {
    createFakeServer({
      notificationKind: "slack",
      webhookHint: "x",
      deliveryError: "Webhook delivery failed: HTTP 404",
    });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.click(await dialog.findByRole("button", { name: "Send a test" }));
    await dialog.findByText(/^The test failed/);

    await user.type(address(dialog), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    await waitFor(() => expect(dialog.queryByText(/^The test failed/)).not.toBeInTheDocument());
  });

  it("forgets the result of a test when the address is removed", async () => {
    createFakeServer({ notificationKind: "slack", deliveryError: "Webhook delivery failed: HTTP 404" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.click(await dialog.findByRole("button", { name: "Send a test" }));
    await dialog.findByText(/^The test failed/);

    await user.click(dialog.getByRole("button", { name: "Remove" }));
    await user.click(dialog.getByRole("button", { name: "Remove address" }));

    await dialog.findByText(notSetUp);
    expect(dialog.queryByText(/^The test failed/)).not.toBeInTheDocument();
  });

  it("saves once on a double click", async () => {
    const { server, requests } = createFakeServer();
    const { release } = holdAnswer(server, "put", "/api/admin/lead-notifications");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);

    await user.dblClick(dialog.getByRole("button", { name: "Save address" }));
    release();

    await dialog.findByText("New leads are sent to Slack.");
    expect(savesOf(requests)).toHaveLength(1);
  });

  it("says that the address is saved when it is replaced by one that looks the same", async () => {
    createFakeServer({ notificationKind: "webhook", webhookHint: "hooks.example" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    expect(await dialog.findByText("Paste a new address to replace the one in use.")).toBeVisible();

    await user.type(address(dialog), "https://hooks.example/other");
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    expect(await dialog.findByText("Address saved.")).toBeVisible();
    await user.type(address(dialog), "h");
    expect(dialog.queryByText("Address saved.")).not.toBeInTheDocument();
  });

  it("does not send an empty address", async () => {
    const { requests } = createFakeServer();
    const { user } = renderAdmin();
    const dialog = await openDialog(user);

    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), "  ");
    await user.click(dialog.getByRole("button", { name: "Save address" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("Enter the address");
    expect(savesOf(requests)).toHaveLength(0);
  });

  it.each(["refused", "cut off"])(
    "does not repeat an address whose save was %s, nor keep it once closed",
    async (how) => {
      const mount = vi.spyOn(QueryClient.prototype, "mount");
      const logs = (["log", "warn", "error"] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => undefined),
      );
      const { server } = createFakeServer();
      if (how === "cut off") server.use(http.put("/api/admin/lead-notifications", () => HttpResponse.error()));
      const { user } = renderAdmin();
      const dialog = await openDialog(user);
      await user.type(
        await dialog.findByRole("textbox", { name: "Webhook address" }),
        "ftp://hooks.example/s3cret-marker",
      );
      await user.click(dialog.getByRole("button", { name: "Save address" }));

      expect(await dialog.findByRole("alert")).not.toHaveTextContent("s3cret-marker");
      await user.click(dialog.getByRole("button", { name: "Close" }));

      await waitFor(() => expect(cachedStates(mount.mock.contexts[0] as QueryClient)).not.toContain("s3cret-marker"));
      expect(document.body.innerHTML).not.toContain("s3cret-marker");
      expect(logs.flatMap((log) => log.mock.calls.flat().map(String)).join()).not.toContain("s3cret-marker");
      expect(address(await openDialog(user))).toHaveValue("");
    },
  );

  it("takes only what it knows from the answer to a save", async () => {
    const mount = vi.spyOn(QueryClient.prototype, "mount");
    const { server } = createFakeServer();
    server.use(
      http.put("/api/admin/lead-notifications", () =>
        HttpResponse.json({ kind: "slack", hasWebhook: true, webhookHint: "hooks.slack.com", webhookUrl: slackUrl }),
      ),
    );
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));
    await dialog.findByText("New leads are sent to Slack.");

    await waitFor(() => expect(cachedStates(mount.mock.contexts[0] as QueryClient)).not.toContain("s3cret-marker"));
  });

  it("shows the server's message when the address cannot be removed, and can try again", async () => {
    const { failNext } = createFakeServer({ notificationKind: "slack", webhookHint: "hooks.slack.com" });
    failNext("PUT", "/api/admin/lead-notifications", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.click(await dialog.findByRole("button", { name: "Remove" }));
    await user.click(dialog.getByRole("button", { name: "Remove address" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("The database is unavailable");
    expect(dialog.getByText("New leads are sent to Slack.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Remove address" }));

    expect(await dialog.findByText(/^Notifications are not set up/)).toBeVisible();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("cannot be told to keep an address that is being removed", async () => {
    const { server, failNext } = createFakeServer({ notificationKind: "slack" });
    const { release } = holdAnswer(server, "put", PATH);
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.click(await dialog.findByRole("button", { name: "Remove" }));
    await user.click(dialog.getByRole("button", { name: "Remove address" }));

    await waitFor(() => expect(dialog.getByRole("button", { name: "Keep address" })).toBeDisabled());
    release();

    expect(await dialog.findByRole("alert")).toHaveTextContent("The database is unavailable");
    await user.click(dialog.getByRole("button", { name: "Keep address" }));
    await user.click(dialog.getByRole("button", { name: "Remove" }));
    // Nothing is left of the attempt before.
    expect(dialog.getByRole("button", { name: "Remove address" })).toBeEnabled();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the focus in the question about the address, and returns it to where it was", async () => {
    createFakeServer({ notificationKind: "slack" });
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.click(await dialog.findByRole("button", { name: "Remove" }));

    const keep = dialog.getByRole("button", { name: "Keep address" });
    expect(keep).toHaveFocus();
    expect(keep).toHaveAccessibleDescription(/^Janua cannot show the address again/);
    await user.keyboard("{Enter}");

    expect(dialog.getByRole("button", { name: "Remove" })).toHaveFocus();
  });

  it("marks the field when the server refuses the address, but not when the server fails", async () => {
    const { failNext } = createFakeServer();
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), "hooks.example/lead");

    await user.click(dialog.getByRole("button", { name: "Save address" }));
    expect(await dialog.findByText(/The database is unavailable/)).toBeVisible();
    expect(address(dialog)).toBeValid();

    await user.click(dialog.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(address(dialog)).toBeInvalid());
    expect(address(dialog)).toHaveAccessibleDescription(/Enter an address that starts with http/);
  });

  it("no longer marks the field once a refused address is changed", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), "hooks.example/lead");
    await user.click(dialog.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(address(dialog)).toBeInvalid());

    await user.type(address(dialog), "s");

    expect(address(dialog)).toBeValid();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(address(dialog)).toHaveValue("hooks.example/leads");
  });

  it.each(["saved", "removed"])(
    "does not say that the address was not %s when the connection broke, because it may have been",
    async (what) => {
      const { server } = createFakeServer({ notificationKind: "slack" });
      server.use(http.put(PATH, () => HttpResponse.error()));
      const { user } = renderAdmin();
      const dialog = await openDialog(user);
      if (what === "saved") {
        await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);
        await user.click(dialog.getByRole("button", { name: "Save address" }));
      } else {
        await user.click(await dialog.findByRole("button", { name: "Remove" }));
        await user.click(dialog.getByRole("button", { name: "Remove address" }));
      }

      const message = `Janua could not confirm that the address was ${what}. Open Notifications to check.`;
      expect(await dialog.findByText(message)).toBeVisible();
      await user.click(dialog.getByRole("button", { name: "Close" }));
      expect(screen.getByText(message)).toBeVisible();
    },
  );

  it.each(["save", "removal"])("says on the page that a %s failed after the dialog was closed", async (what) => {
    const { server, failNext } = createFakeServer({ notificationKind: "slack" });
    const { release } = holdAnswer(server, "put", PATH);
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    if (what === "save") {
      await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);
      await user.click(dialog.getByRole("button", { name: "Save address" }));
    } else {
      await user.click(await dialog.findByRole("button", { name: "Remove" }));
      await user.click(dialog.getByRole("button", { name: "Remove address" }));
    }
    await user.click(dialog.getByRole("button", { name: "Close" }));
    release();

    const message = `The address for leads could not be ${what === "save" ? "saved" : "removed"}: The database is unavailable`;
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("holds the address in no cache while it is being saved, and sets no timers over and over", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const mount = vi.spyOn(QueryClient.prototype, "mount");
    const { server, requests } = createFakeServer();
    const { release } = holdAnswer(server, "put", PATH);
    const { user } = renderAdmin();
    const dialog = await openDialog(user);
    await user.type(await dialog.findByRole("textbox", { name: "Webhook address" }), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));
    const client = mount.mock.contexts[0] as QueryClient;
    await waitFor(() => expect(client.isMutating()).toBe(1));
    expect(cachedStates(client)).not.toContain("s3cret-marker");
    await user.click(dialog.getByRole("button", { name: "Close" }));

    // A timer that is set again and again with no delay would hold the clock where it is.
    const before = Date.now();
    for (let count = 0; count < 20; count++) await vi.advanceTimersToNextTimerAsync();
    expect(Date.now() - before).toBeGreaterThan(5_000);
    expect(cachedStates(client)).not.toContain("s3cret-marker");

    release();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(savesOf(requests).map(({ body }) => body)).toEqual([{ webhookUrl: slackUrl }]);
    expect(cachedStates(client)).not.toContain("s3cret-marker");
  });

  it("keeps what was saved when an answer from before the save arrives late", async () => {
    const { server } = createFakeServer();
    const { user } = renderAdmin();
    const first = await openDialog(user);
    await first.findByText(/^Notifications are not set up/);
    await user.click(first.getByRole("button", { name: "Close" }));
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    let isAnswered = false;
    server.use(
      http.get(
        "/api/admin/lead-notifications",
        async () => {
          await isReleased;
          isAnswered = true;
          return HttpResponse.json({ kind: "none", hasWebhook: false, webhookHint: null });
        },
        { once: true },
      ),
    );
    // Shows what it knows from before, and asks again.
    const dialog = await openDialog(user);
    await user.type(address(dialog), slackUrl);
    await user.click(dialog.getByRole("button", { name: "Save address" }));
    await dialog.findByText("New leads are sent to Slack.");

    release();
    await waitFor(() => expect(isAnswered).toBe(true));
    // One more round trip, after which the late answer has arrived too.
    await user.click(dialog.getByRole("button", { name: "Send a test" }));
    await dialog.findByText("Test sent. Check the channel.");

    expect(dialog.getByText("New leads are sent to Slack.")).toBeVisible();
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
