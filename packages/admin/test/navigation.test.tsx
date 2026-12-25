import { cleanup, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeServer, makeLead } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

/** Something only that page shows. */
const pageMarkers = {
  leads: () => screen.findByRole("button", { name: "Refresh Leads" }),
  knowledge: () => screen.findByRole("heading", { name: "Business basics" }),
  assistant: () => screen.findByRole("textbox", { name: "Answers per day" }),
  activity: () => screen.findByRole("heading", { name: "Questions without an answer" }),
  system: () => screen.findByRole("heading", { name: "Background work" }),
  site: () => screen.findByRole("heading", { name: "Install widget" }),
  backup: () => screen.findByRole("link", { name: "Download backup" }),
};

describe("navigation", () => {
  it("switches pages with the navigation links", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    await pageMarkers.leads();

    await user.click(screen.getByRole("link", { name: "Business Knowledge" }));
    expect(await pageMarkers.knowledge()).toBeVisible();
    expect(screen.queryByRole("button", { name: "Refresh Leads" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Assistant" }));
    expect(await pageMarkers.assistant()).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Business basics" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Website Widget" }));
    expect(await pageMarkers.site()).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Answers per day" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Backup" }));
    expect(await pageMarkers.backup()).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Install widget" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    expect(await pageMarkers.leads()).toBeVisible();
    expect(screen.queryByRole("link", { name: "Download backup" })).not.toBeInTheDocument();
  });

  it.each([
    ["/", "leads"],
    ["/leads", "leads"],
    ["/knowledge", "knowledge"],
    ["/assistant", "assistant"],
    ["/activity", "activity"],
    ["/system", "system"],
    ["/site", "site"],
    ["/backup", "backup"],
    ["/no-such-page", "leads"],
  ] as const)("opening %s shows the %s page", async (route, page) => {
    createFakeServer();
    renderAdmin({ route });

    expect(await pageMarkers[page]()).toBeVisible();
  });
});

describe("the sidebar", () => {
  it("hides the navigation text when collapsed, and is still collapsed on the next visit", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    expect(await screen.findByText("Lead Inbox")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    expect(screen.queryByText("Lead Inbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lead Inbox" })).toBeVisible();
    expect(localStorage.getItem("janua:sidebarCollapsed")).toBe("true");

    cleanup();
    renderAdmin();

    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toBeVisible();
    expect(screen.queryByText("Lead Inbox")).not.toBeInTheDocument();
  });

  it("shows the navigation text again when expanded", async () => {
    localStorage.setItem("janua:sidebarCollapsed", "true");
    createFakeServer();
    const { user } = renderAdmin();

    await user.click(await screen.findByRole("button", { name: "Expand sidebar" }));

    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
    expect(screen.getByText("Lead Inbox")).toBeVisible();
    expect(localStorage.getItem("janua:sidebarCollapsed")).toBe("false");
  });

  it("reaches each navigation item with a single press of Tab", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    await pageMarkers.leads();

    for (const name of [
      "Lead Inbox",
      "Business Knowledge",
      "Assistant",
      "Activity",
      "System",
      "Website Widget",
      "Backup",
    ]) {
      await user.tab();
      expect(screen.getByRole("link", { name })).toHaveFocus();
    }
    await user.tab();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveFocus();
  });
});

describe("the version in the sidebar", () => {
  it.each([
    [true, "Version 0.2.0"],
    [false, "Version 0.2.0 (built from source)"],
  ])("is shown when isRelease is %s", async (isRelease, text) => {
    createFakeServer({ version: "0.2.0", isRelease });
    renderAdmin();

    expect(await screen.findByText(text)).toBeVisible();
  });

  it("is left out while the sidebar is collapsed", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    await screen.findByText(/^Version/);

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(screen.queryByText(/^Version/)).not.toBeInTheDocument();
  });

  it("is left out when it cannot be loaded, without an error", async () => {
    const { failNext, requests } = createFakeServer();
    failNext("GET", "/api/admin/settings", 500, "SERVER_ERROR", "No settings");
    renderAdmin({ route: "/backup" });
    await pageMarkers.backup();
    await waitFor(() => expect(requests.map(({ path }) => path)).toContain("/api/admin/settings"));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByText(/^Version/)).not.toBeInTheDocument();
    expect(screen.queryByText("No settings")).not.toBeInTheDocument();
  });
});

describe("the number of new leads in the sidebar", () => {
  const makeLeads = (count: number, status: "new" | "contacted" = "new") =>
    Array.from({ length: count }, (_, index) => makeLead({ id: `${status}_${index}`, status }));
  const inboxLink = () => screen.getByRole("link", { name: /^Lead Inbox/ });
  const countRequests = (requests: Array<{ path: string }>) =>
    requests.filter(({ path }) => path === "/api/admin/leads/counts").length;

  it("stands next to Lead Inbox on every page", async () => {
    createFakeServer({ leads: [...makeLeads(3), ...makeLeads(2, "contacted")] });
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("link", { name: "Lead Inbox, 3 new" })).toHaveTextContent("Lead Inbox3");
  });

  it.each([
    [99, "99"],
    [100, "99+"],
  ])("shows %i new leads as %s", async (count, shown) => {
    createFakeServer({ leads: makeLeads(count) });
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("link", { name: `Lead Inbox, ${shown} new` })).toHaveTextContent(
      `Lead Inbox${shown}`,
    );
  });

  it("is left out when there are none", async () => {
    const { requests } = createFakeServer({ leads: makeLeads(2, "contacted") });
    renderAdmin({ route: "/site" });
    await pageMarkers.site();
    await waitFor(() => expect(countRequests(requests)).toBe(1));
    // Long enough for the answer to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.getByRole("link", { name: "Lead Inbox" })).toHaveTextContent(/^Lead Inbox$/);
  });

  it("is still in the link's name when the sidebar is collapsed", async () => {
    localStorage.setItem("janua:sidebarCollapsed", "true");
    createFakeServer({ leads: makeLeads(3) });
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("link", { name: "Lead Inbox, 3 new" })).toBeVisible();
    expect(screen.queryByText("3")).not.toBeInTheDocument();
  });

  it("is asked for every 60 seconds, but not while the browser tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests } = createFakeServer({ leads: makeLeads(1) });
    renderAdmin({ route: "/leads" });
    await screen.findByRole("link", { name: "Lead Inbox, 1 new" });
    state.leads = makeLeads(2);

    await vi.advanceTimersByTimeAsync(55_000);
    expect(countRequests(requests)).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await screen.findByRole("link", { name: "Lead Inbox, 2 new" })).toBeVisible();
    // Once for the sidebar and the page together.
    expect(countRequests(requests)).toBe(2);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    state.leads = makeLeads(3);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(countRequests(requests)).toBe(2);

    visibility.mockReturnValue("visible");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await screen.findByRole("link", { name: "Lead Inbox, 3 new" })).toBeVisible();
  });

  it("shows why it cannot be loaded, and does not make a number up", async () => {
    const { failNext } = createFakeServer({ leads: makeLeads(3) });
    failNext("GET", "/api/admin/leads/counts", 500, "SERVER_ERROR", "The database is unavailable");
    renderAdmin({ route: "/site" });

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(inboxLink()).toHaveTextContent(/^Lead Inbox$/);
  });
});
