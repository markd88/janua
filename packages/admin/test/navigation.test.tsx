import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createFakeServer } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

/** Something only that page shows. */
const pageMarkers = {
  leads: () => screen.findByRole("button", { name: "Refresh Leads" }),
  knowledge: () => screen.findByRole("heading", { name: "Business basics" }),
  site: () => screen.findByRole("heading", { name: "Install widget" }),
};

describe("navigation", () => {
  it("switches pages with the three navigation links", async () => {
    createFakeServer();
    const { user } = renderAdmin();
    await pageMarkers.leads();

    await user.click(screen.getByRole("link", { name: "Business Knowledge" }));
    expect(await pageMarkers.knowledge()).toBeVisible();
    expect(screen.queryByRole("button", { name: "Refresh Leads" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Website Widget" }));
    expect(await pageMarkers.site()).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Business basics" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Lead Inbox" }));
    expect(await pageMarkers.leads()).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Install widget" })).not.toBeInTheDocument();
  });

  it.each([
    ["/", "leads"],
    ["/leads", "leads"],
    ["/knowledge", "knowledge"],
    ["/site", "site"],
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

    for (const name of ["Lead Inbox", "Business Knowledge", "Website Widget"]) {
      await user.tab();
      expect(screen.getByRole("link", { name })).toHaveFocus();
    }
    await user.tab();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveFocus();
  });
});
