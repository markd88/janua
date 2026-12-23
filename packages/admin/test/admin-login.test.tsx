import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { createFakeServer, makeLead, makeMessage, makeQaPair } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

describe("signing in", () => {
  it("asks a visitor without a session for the Admin password", async () => {
    createFakeServer({ authenticated: false });
    renderAdmin();

    expect(await screen.findByLabelText("Admin password")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Janua Admin" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Lead Inbox" })).not.toBeInTheDocument();
  });

  it("opens the Admin UI after the correct password", async () => {
    const { requests } = createFakeServer({ authenticated: false, password: "open-sesame" });
    const { user } = renderAdmin();

    await user.type(await screen.findByLabelText("Admin password"), "open-sesame");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("link", { name: "Lead Inbox" })).toBeVisible();
    expect(screen.getByText("Signed in")).toBeVisible();
    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/admin/login",
      query: {},
      body: { password: "open-sesame" },
    });
  });

  it("shows the server's message and stays on the sign-in page after a wrong password", async () => {
    createFakeServer({ authenticated: false });
    const { user } = renderAdmin();

    await user.type(await screen.findByLabelText("Admin password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Invalid admin password")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByText("Signed in")).not.toBeInTheDocument();
  });

  it("sends nothing when the password is empty", async () => {
    const { requests } = createFakeServer({ authenticated: false });
    const { user } = renderAdmin();

    const password = await screen.findByLabelText("Admin password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    // A second, valid attempt proves that the first had its chance to send a request.
    await user.type(password, "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Invalid admin password");

    expect(requests.filter((request) => request.path === "/api/admin/login")).toHaveLength(1);
  });

  it("removes the confirmation after 2 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state } = createFakeServer({ authenticated: false });
    const { user } = renderAdmin();
    await user.type(await screen.findByLabelText("Admin password"), state.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Signed in");

    await vi.advanceTimersByTimeAsync(1_500);
    expect(screen.getByText("Signed in")).toBeVisible();
    await vi.advanceTimersByTimeAsync(500);
    await waitFor(() => expect(screen.queryByText("Signed in")).not.toBeInTheDocument(), { timeout: 100 });
  });

  it("shows the server's message when it cannot check the session, and can still sign in", async () => {
    const { state, failNext } = createFakeServer();
    failNext("GET", "/api/admin/session", 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    await user.type(screen.getByLabelText("Admin password"), state.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("link", { name: "Lead Inbox" })).toBeVisible();
    await waitFor(() => expect(screen.queryByText("The database is unavailable")).not.toBeInTheDocument());
  });

  it("stays on the sign-in page with an error when the session check is answered with a web page", async () => {
    const { server } = createFakeServer();
    server.use(http.get("/api/admin/session", () => HttpResponse.html("<html><body>Proxy sign-in</body></html>")));
    renderAdmin();

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Lead Inbox" })).not.toBeInTheDocument();
  });

  it.each([
    ["empty", null],
    ["something else", "{}"],
  ])("stays on the sign-in page with an error when the answer to the session check is %s", async (_name, body) => {
    const { server } = createFakeServer();
    server.use(http.get("/api/admin/session", () => new HttpResponse(body, { status: 200 })));
    renderAdmin();

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Lead Inbox" })).not.toBeInTheDocument();
  });

  it.each([
    ["empty", null],
    ["something else", "{}"],
  ])("stays on the sign-in page with an error when the answer to the password is %s", async (_name, body) => {
    const { server, state } = createFakeServer({ authenticated: false });
    server.use(http.post("/api/admin/login", () => new HttpResponse(body, { status: 200 })));
    const { user } = renderAdmin();

    await user.type(await screen.findByLabelText("Admin password"), state.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByText("Signed in")).not.toBeInTheDocument();
  });

  it("goes straight in when a session exists", async () => {
    const { requests } = createFakeServer();
    renderAdmin();

    expect(await screen.findByRole("link", { name: "Lead Inbox" })).toBeVisible();
    expect(screen.queryByLabelText("Admin password")).not.toBeInTheDocument();
    expect(requests.some((request) => request.path === "/api/admin/login")).toBe(false);
  });
});

describe("a session that ends while the Admin UI is open", () => {
  it("returns to the sign-in page when loading data is refused, and works again after signing in", async () => {
    const { state } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");

    state.authenticated = false;
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    await user.type(screen.getByLabelText("Admin password"), state.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Ada Park")).toBeVisible();
    expect(screen.queryByText("Session expired. Please sign in again.")).not.toBeInTheDocument();
  });

  it("shows nothing loaded before it ended after signing in again", async () => {
    const { server, state } = createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });
    const { user } = renderAdmin();
    await screen.findByText("Ada Park");
    state.authenticated = false;
    await user.click(screen.getByRole("button", { name: "Refresh Leads" }));
    await screen.findByText("Session expired. Please sign in again.");

    state.leads = [makeLead({ name: "Ben Ortiz" })];
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    // Returns nothing, so the fake server's own handler answers, only later.
    server.use(http.get("/api/admin/leads", () => isReleased));
    await user.type(screen.getByLabelText("Admin password"), state.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    try {
      expect(await screen.findByRole("button", { name: "Refresh Leads" })).toBeVisible();
      expect(screen.queryByText("Ada Park")).not.toBeInTheDocument();
    } finally {
      release();
    }
    expect(await screen.findByText("Ben Ortiz")).toBeVisible();
    expect(screen.queryByText("Ada Park")).not.toBeInTheDocument();
  });

  it("returns to the sign-in page when saving is refused", async () => {
    const { state } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByDisplayValue(state.businessInfo.businessName);

    state.authenticated = false;
    await user.click(screen.getByRole("button", { name: "Save Business Info" }));

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByText("Business info saved")).not.toBeInTheDocument();
  });

  it("returns to the sign-in page when a new lead status is refused", async () => {
    const { state } = createFakeServer({ leads: [makeLead()] });
    const { user } = renderAdmin();
    const status = await screen.findByRole("combobox");

    state.authenticated = false;
    await user.click(status);
    await user.click(await screen.findByRole("option", { name: "Contacted" }));

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
    expect(screen.queryByText("Lead status updated")).not.toBeInTheDocument();
  });

  it.each(["Add FAQ", "Save", "Delete"])(
    "returns to the sign-in page when the %s of a FAQ is refused",
    async (action) => {
      const { state } = createFakeServer({ knowledge: [makeQaPair()] });
      const { user } = renderAdmin({ route: "/knowledge" });
      await screen.findByRole("button", { name: "Edit" });
      if (action === "Save") await user.click(screen.getByRole("button", { name: "Edit" }));
      if (action === "Add FAQ") {
        await user.click(screen.getByRole("button", { name: "Add FAQ" }));
        await user.type(screen.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
        await user.type(screen.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
      }

      state.authenticated = false;
      await user.click(screen.getByRole("button", { name: action }));

      expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
      expect(screen.getByLabelText("Admin password")).toBeVisible();
      expect(screen.queryByText(/^Q&A /)).not.toBeInTheDocument();
    },
  );

  it("returns to the sign-in page when another page of a list is refused", async () => {
    const leads = Array.from({ length: 21 }, (_, index) => makeLead({ id: `lead_${index + 1}` }));
    const { state } = createFakeServer({ leads });
    const { user } = renderAdmin();
    const nextPage = await screen.findByRole("button", { name: "Go to next page" });

    state.authenticated = false;
    await user.click(nextPage);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
  });

  it("returns to the sign-in page when loading the install code is refused", async () => {
    const { state } = createFakeServer();
    const { user } = renderAdmin();
    const link = await screen.findByRole("link", { name: "Website Widget" });

    state.authenticated = false;
    await user.click(link);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
  });

  it("requests nothing more once the session has expired", async () => {
    const { state, requests } = createFakeServer();
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByDisplayValue(state.businessInfo.businessName);
    await screen.findByText("Add your first customer question");
    await waitFor(() => expect(requests.some((request) => request.path === "/api/admin/knowledge")).toBe(true));
    const countBefore = requests.length;

    state.authenticated = false;
    await user.click(screen.getByRole("button", { name: "Save Business Info" }));
    await screen.findByText("Session expired. Please sign in again.");
    // Long enough for a request that the page would have sent on its way out.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requests.slice(countBefore).map((request) => request.method)).toEqual(["PUT"]);
  });

  it("returns to the sign-in page when loading a conversation is refused", async () => {
    const { state } = createFakeServer({ leads: [makeLead()] });
    const { user } = renderAdmin();
    const showConversation = await screen.findByRole("button", { name: "Show conversation" });

    state.authenticated = false;
    await user.click(showConversation);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
  });

  it("stops requesting an open conversation once the session has expired", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests } = createFakeServer({
      leads: [makeLead({ conversationId: "conversation_9" })],
      messages: { conversation_9: [makeMessage({ content: "First message" })] },
    });
    const { user } = renderAdmin();
    await user.click(await screen.findByRole("button", { name: "Show conversation" }));
    await screen.findByText("First message");

    state.authenticated = false;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const countBefore = requests.length;
    await vi.advanceTimersByTimeAsync(6_000);

    expect(requests).toHaveLength(countBefore);
  });
});
