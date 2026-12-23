import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createFakeServer, makeLead } from "./fake-server.js";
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

  it("returns to the sign-in page when loading a conversation is refused", async () => {
    const { state } = createFakeServer({ leads: [makeLead()] });
    const { user } = renderAdmin();
    const showConversation = await screen.findByRole("button", { name: "Show conversation" });

    state.authenticated = false;
    await user.click(showConversation);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    expect(screen.getByLabelText("Admin password")).toBeVisible();
  });

  it.todo("stops requesting an open conversation once the session has expired");
});
