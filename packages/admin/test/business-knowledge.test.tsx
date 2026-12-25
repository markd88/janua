import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import type { SetupServer } from "msw/node";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { advanceClockTo } from "./fake-clock.js";
import {
  createFakeServer,
  makeBusinessInfo,
  makeQaPair,
  makeUnansweredQuestion,
  type RecordedRequest,
} from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const saves = (requests: RecordedRequest[]) =>
  requests.filter((request) => request.method === "PUT" && request.path === "/api/admin/business-info");

/** Clicks Edit in the row of a question. */
async function openEditor(user: UserEvent, question: string): Promise<void> {
  const cell = await screen.findByRole("rowheader", { name: question });
  await user.click(within(cell.closest("tr")!).getByRole("button", { name: "Edit" }));
}

/** Resolves once the fake server has answered the next request with this method. */
function waitForAnswer(server: SetupServer, method: string): Promise<void> {
  return new Promise((resolve) => {
    server.events.on("request:end", ({ request }) => {
      if (request.method === method) resolve();
    });
  });
}

/** Makes one edit, and checks that it is sent 800 ms later: not before, and not much after. */
async function expectAutoSave(requests: RecordedRequest[], edit: () => Promise<void>): Promise<void> {
  const beforeEdit = Date.now();
  await edit();
  const afterEdit = Date.now();
  await advanceClockTo(beforeEdit + 750);
  expect(saves(requests)).toHaveLength(0);
  await advanceClockTo(afterEdit + 800);
  await waitFor(() => expect(saves(requests)).toHaveLength(1), { timeout: 100 });
}

describe("business info", () => {
  const businessInfo = makeBusinessInfo({
    businessName: "Harbor Dental",
    customFields: { parking: "Behind the building" },
  });

  // Auto-save waits on a timer. Time still passes by itself, so that requests can finish.
  beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));

  it("shows what the server has, and saves nothing just because it loaded", async () => {
    const { requests } = createFakeServer({ businessInfo });
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByDisplayValue("Harbor Dental")).toBe(
      screen.getByRole("textbox", { name: "Business name" }),
    );
    expect(screen.getByRole("textbox", { name: "Phone" })).toHaveValue(businessInfo.phone);
    expect(screen.getByRole("textbox", { name: "Email" })).toHaveValue(businessInfo.email);
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue(businessInfo.address);
    expect(screen.getByRole("textbox", { name: "Store hours" })).toHaveValue(businessInfo.storeHours);
    expect(screen.getByRole("textbox", { name: /^Business description/ })).toHaveValue(businessInfo.services);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(saves(requests)).toEqual([]);
  });

  it("saves by itself 800 ms after an edit", async () => {
    const { requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");

    await expectAutoSave(requests, () => user.type(name, "s"));

    expect(await screen.findByText("Business info saved")).toBeVisible();
    expect(saves(requests).map((request) => request.body)).toEqual([
      { ...businessInfo, businessName: "Harbor Dentals" },
    ]);
    expect(name).toHaveValue("Harbor Dentals");
  });

  it("keeps a space at the end of what is typed after auto-save, although the server trims it", async () => {
    const { requests, state } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");

    await expectAutoSave(requests, () => user.type(name, " "));

    expect(await screen.findByText("Business info saved")).toBeVisible();
    expect(state.businessInfo.businessName).toBe("Harbor Dental");
    expect(name).toHaveValue("Harbor Dental ");
  });

  it("saves at once, and only once, when Save Business Info is clicked", async () => {
    const { requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.type(await screen.findByDisplayValue("Harbor Dental"), " Clinic");
    await user.click(screen.getByRole("button", { name: "Save Business Info" }));

    // Sooner than auto-save would.
    expect(await screen.findByText("Business info saved", {}, { timeout: 400 })).toBeVisible();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves(requests).map((request) => request.body)).toEqual([
      { ...businessInfo, businessName: "Harbor Dental Clinic" },
    ]);
  });

  it("shows the server's message when the business name is empty", async () => {
    const { state } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.clear(await screen.findByDisplayValue("Harbor Dental"));
    await user.click(screen.getByRole("button", { name: "Save Business Info" }));

    expect(await screen.findByText(/^businessName: Too small/)).toBeVisible();
    expect(screen.queryByText("Business info saved")).not.toBeInTheDocument();
    expect(state.businessInfo.businessName).toBe("Harbor Dental");
  });

  it("shows the server's message and keeps the edit when auto-save fails", async () => {
    const { failNext, requests, state } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");
    failNext("PUT", "/api/admin/business-info", 500, "SERVER_ERROR", "The database is read-only");

    await expectAutoSave(requests, () => user.type(name, "s"));

    expect(await screen.findByText("The database is read-only")).toBeVisible();
    expect(name).toHaveValue("Harbor Dentals");
    expect(screen.queryByText("Business info saved")).not.toBeInTheDocument();
    expect(state.businessInfo.businessName).toBe("Harbor Dental");
  });

  it("says what to do and keeps the edit when auto-save cannot reach the server", async () => {
    const { server, requests, state } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");
    server.use(http.put("/api/admin/business-info", () => HttpResponse.error(), { once: true }));

    await user.type(name, "s");

    expect(await screen.findByText("Could not reach the server. Check your connection and try again.")).toBeVisible();
    expect(name).toHaveValue("Harbor Dentals");
    expect(screen.queryByText("Business info saved")).not.toBeInTheDocument();
    expect(state.businessInfo.businessName).toBe("Harbor Dental");

    await user.click(screen.getByRole("button", { name: "Save Business Info" }));

    expect(await screen.findByText("Business info saved")).toBeVisible();
    expect(saves(requests)).toHaveLength(1);
    expect(state.businessInfo.businessName).toBe("Harbor Dentals");
  });

  it("says that the info is loading, but not after loading has failed", async () => {
    const { server, failNext } = createFakeServer({ businessInfo });
    failNext("GET", "/api/admin/business-info", 500, "SERVER_ERROR", "The database is unavailable");
    const { release } = holdAnswer(server, "get", "/api/admin/business-info");
    renderAdmin({ route: "/knowledge" });

    try {
      expect(await screen.findByText("Loading business info...")).toBeVisible();
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.queryByText("Loading business info...")).not.toBeInTheDocument();
  });

  it("keeps an email address the server refuses, and says why", async () => {
    const { requests, state } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const email = await screen.findByRole("textbox", { name: "Email" });

    await user.clear(email);
    await expectAutoSave(requests, () => user.type(email, "front-desk@"));

    expect(await screen.findByText("email: Invalid email address")).toBeVisible();
    expect(email).toHaveValue("front-desk@");
    expect(state.businessInfo.email).toBe(businessInfo.email);
  });

  it("keeps what is typed while a save is in progress, and saves that too", async () => {
    const { server, requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");
    const { release } = holdAnswer(server, "put", "/api/admin/business-info");

    try {
      await user.type(name, "s");
      await vi.advanceTimersByTimeAsync(900);
      await user.type(name, " &");
      await vi.advanceTimersByTimeAsync(900);
      await user.type(name, " Co");
      await vi.advanceTimersByTimeAsync(900);
      // The first save is still held back, and no other one has overtaken it.
      expect(saves(requests)).toEqual([]);
    } finally {
      release();
    }

    await waitFor(() => expect(saves(requests)).toHaveLength(2));
    await screen.findByText("Business info saved");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves(requests).map((request) => request.body)).toEqual([
      { ...businessInfo, businessName: "Harbor Dentals" },
      { ...businessInfo, businessName: "Harbor Dentals & Co" },
    ]);
    expect(name).toHaveValue("Harbor Dentals & Co");
  });

  it("saves what was typed during a save that then fails", async () => {
    const { server, requests, state, failNext } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");
    failNext("PUT", "/api/admin/business-info", 500, "SERVER_ERROR", "The database is read-only");
    const { release } = holdAnswer(server, "put", "/api/admin/business-info");

    try {
      await user.type(name, "s");
      await vi.advanceTimersByTimeAsync(900);
      await user.type(name, " Ltd");
      await vi.advanceTimersByTimeAsync(900);
    } finally {
      release();
    }

    expect(await screen.findByText("Business info saved")).toBeVisible();
    expect(saves(requests)).toHaveLength(2);
    expect(state.businessInfo.businessName).toBe("Harbor Dentals Ltd");
    await waitFor(() => expect(screen.queryByText("The database is read-only")).not.toBeInTheDocument());
  });

  it("saves an edit when the merchant leaves the page before auto-save runs", async () => {
    const { requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.type(await screen.findByDisplayValue("Harbor Dental"), "s");

    await user.click(screen.getByRole("link", { name: "Website Widget" }));

    // Sooner than auto-save would.
    expect(await screen.findByText("Business info saved", {}, { timeout: 400 })).toBeVisible();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves(requests).map((request) => request.body)).toEqual([
      { ...businessInfo, businessName: "Harbor Dentals" },
    ]);
  });

  it("saves an edit when the browser closes or reloads the page before auto-save runs", async () => {
    const { requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.type(await screen.findByDisplayValue("Harbor Dental"), "s");

    window.dispatchEvent(new Event("pagehide"));

    await waitFor(() => expect(saves(requests)).toHaveLength(1), { timeout: 400 });
  });

  it("shows the edit when the merchant comes back while it is still being saved", async () => {
    const { server, requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.type(await screen.findByDisplayValue("Harbor Dental"), "s");
    const { release } = holdAnswer(server, "put", "/api/admin/business-info");

    try {
      await user.click(screen.getByRole("link", { name: "Website Widget" }));
      await screen.findByRole("heading", { name: "Install widget" });
      await user.click(screen.getByRole("link", { name: "Business Knowledge" }));
      // Long enough for the info to load, which would still be the old one.
      await vi.advanceTimersByTimeAsync(300);
      expect(screen.queryByDisplayValue("Harbor Dental")).not.toBeInTheDocument();
    } finally {
      release();
    }

    expect(await screen.findByDisplayValue("Harbor Dentals")).toBeVisible();
    expect(saves(requests)).toHaveLength(1);
  });

  it("saves once when Save Business Info is clicked and that save takes longer than the auto-save delay", async () => {
    const { server, requests } = createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.type(await screen.findByDisplayValue("Harbor Dental"), "s");
    const { release } = holdAnswer(server, "put", "/api/admin/business-info");

    try {
      await user.click(screen.getByRole("button", { name: "Save Business Info" }));
      await vi.advanceTimersByTimeAsync(2_000);
    } finally {
      release();
    }

    expect(await screen.findByText("Business info saved")).toBeVisible();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves(requests)).toHaveLength(1);
  });

  it("does not offer an empty form that would overwrite the stored info when loading failed", async () => {
    const { requests, failNext } = createFakeServer({ businessInfo });
    failNext("GET", "/api/admin/business-info", 500, "SERVER_ERROR", "The database is unavailable");
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Business Info" })).not.toBeInTheDocument();
    expect(saves(requests)).toEqual([]);
  });

  it.each([
    ["is null", null],
    ["is a text", "Welcome"],
    ["is a list", []],
    ["has nothing", {}],
    // Saving without them would delete those that are stored.
    ["has no custom fields", { businessInfo: { ...businessInfo, customFields: undefined } }],
  ])("offers no form when a successful answer %s", async (_name, body) => {
    const { server } = createFakeServer({ businessInfo });
    server.use(http.get("/api/admin/business-info", () => HttpResponse.json(body)));
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save Business Info" })).not.toBeInTheDocument();
  });

  it("saves nothing on load when a custom field has spaces around its value", async () => {
    const withSpaces = { ...businessInfo, customFields: { parking: " Behind the building " } };
    const { requests } = createFakeServer({ businessInfo: withSpaces });
    const { user } = renderAdmin({ route: "/knowledge" });
    const phone = await screen.findByRole("textbox", { name: "Phone" });

    await vi.advanceTimersByTimeAsync(3_000);
    expect(saves(requests)).toEqual([]);

    await expectAutoSave(requests, () => user.type(phone, "8"));
    expect(saves(requests)[0]?.body).toEqual({ ...withSpaces, phone: `${businessInfo.phone}8` });
  });

  it("sends no waiting save once the session has expired", async () => {
    const { state, requests } = createFakeServer({ businessInfo, knowledge: [makeQaPair()] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const name = await screen.findByDisplayValue("Harbor Dental");
    const deleteFaq = await screen.findByRole("button", { name: "Delete" });

    state.authenticated = false;
    await user.type(name, "s");
    await user.click(deleteFaq);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeVisible();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(saves(requests)).toEqual([]);
  });

  it("explains the business description", async () => {
    createFakeServer({ businessInfo });
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.hover(await screen.findByLabelText("Business description help"));

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Tell the AI about your website and business so it can answer customers accurately.",
    );
  });
});

describe("the FAQ", () => {
  const walkIns = makeQaPair({
    id: "qa_1",
    question: "Do you take walk-ins?",
    answer: "Yes, on weekdays.",
    tags: ["visit"],
  });
  const parking = makeQaPair({ id: "qa_2", question: "Is there parking?", answer: "Behind the building." });
  /** Updated last first: "Question 21" is alone on the second page. */
  const twentyOneQuestions = Array.from({ length: 21 }, (_, index) =>
    makeQaPair({
      id: `qa_${index + 1}`,
      question: `Question ${index + 1}`,
      updatedAt: new Date(Date.UTC(2026, 0, 31 - index)).toISOString(),
    }),
  );

  it("shows the questions and answers", async () => {
    createFakeServer({ knowledge: [walkIns, parking] });
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByRole("row", { name: /Do you take walk-ins\?.*Yes, on weekdays\./ })).toBeVisible();
    expect(screen.getByRole("row", { name: /Is there parking\?.*Behind the building\./ })).toBeVisible();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Question",
      "Answer",
      "Actions",
    ]);
  });

  it("sorts by question, in the other direction after a click on the heading", async () => {
    createFakeServer({ knowledge: [parking, walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByText("Is there parking?");
    const questions = () => screen.getAllByRole("rowheader").map((cell) => cell.textContent);
    expect(questions()).toEqual(["Do you take walk-ins?", "Is there parking?"]);

    await user.click(screen.getByRole("button", { name: "Question" }));

    expect(questions()).toEqual(["Is there parking?", "Do you take walk-ins?"]);
  });

  it("loads the second page when there are 21 questions", async () => {
    const { requests } = createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByText("Question 1");
    expect(screen.queryByText("Question 21")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByText("Question 21")).toBeVisible();
    expect(screen.queryByText("Question 1")).not.toBeInTheDocument();
    expect(requests).toContainEqual({
      method: "GET",
      path: "/api/admin/knowledge",
      query: { page: "2", limit: "20" },
      body: undefined,
    });
  });

  it("adds a question from the Add FAQ dialog", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByText("Do you take walk-ins?");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog", { name: "Add FAQ" }));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

    expect(await screen.findByText("Q&A added")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Do you offer refunds\?.*Within 30 days\./ })).toBeVisible();
    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/admin/knowledge",
      query: {},
      body: { question: "Do you offer refunds?", answer: "Within 30 days.", tags: [] },
    });
  });

  it("adds nothing when the Add FAQ dialog is cancelled", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByText("Do you take walk-ins?");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("shows the server's message when adding a question fails", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await screen.findByText("Do you take walk-ins?");
    failNext("POST", "/api/admin/knowledge", 500, "SERVER_ERROR", "The database is read-only");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

    // In the dialog, which covers the error bar of the page.
    expect(await dialog.findByText("The database is read-only")).toBeVisible();
    await waitFor(() => expect(screen.getAllByText("The database is read-only")).toHaveLength(2));
    expect(screen.queryByText("Q&A added")).not.toBeInTheDocument();
  });

  it("saves a question from the editor and keeps its tags", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns, parking] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = within(await screen.findByRole("row", { name: /Do you take walk-ins\?/ }));

    await user.click(row.getByRole("button", { name: "Edit" }));
    expect(screen.getByDisplayValue("Do you take walk-ins?")).toBeVisible();
    expect(screen.getByDisplayValue("Yes, on weekdays.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Q&A updated")).toBeVisible();
    expect(await screen.findByRole("row", { name: /Do you take walk-ins\?.*Yes, on weekdays\./ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(requests).toContainEqual({
      method: "PUT",
      path: "/api/admin/knowledge/qa_1",
      query: {},
      body: { question: "Do you take walk-ins?", answer: "Yes, on weekdays.", tags: ["visit"] },
    });
  });

  it("changes nothing when editing a question is cancelled", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const countBefore = requests.length;

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByRole("row", { name: /Do you take walk-ins\?.*Yes, on weekdays\./ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(requests).toHaveLength(countBefore);
  });

  it("deletes a question", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns, parking] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = within(await screen.findByRole("row", { name: /Is there parking\?/ }));

    await user.click(row.getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Q&A deleted")).toBeVisible();
    expect(screen.queryByText("Is there parking?")).not.toBeInTheDocument();
    expect(screen.getByText("Do you take walk-ins?")).toBeVisible();
    expect(requests).toContainEqual({
      method: "DELETE",
      path: "/api/admin/knowledge/qa_2",
      query: {},
      body: undefined,
    });
  });

  it("shows the server's message and keeps the question when deleting fails", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    failNext("DELETE", "/api/admin/knowledge/qa_1", 500, "SERVER_ERROR", "The database is read-only");

    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(await screen.findByText("The database is read-only")).toBeVisible();
    expect(screen.getByText("Do you take walk-ins?")).toBeVisible();
    expect(screen.queryByText("Q&A deleted")).not.toBeInTheDocument();
  });

  it("suggests adding a first question when there is none", async () => {
    createFakeServer({ knowledge: [] });
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByText("Add your first customer question")).toBeVisible();
  });

  it("says that the questions are loading, but not after loading has failed", async () => {
    const { server, failNext } = createFakeServer({ knowledge: [walkIns] });
    failNext("GET", "/api/admin/knowledge", 500, "SERVER_ERROR", "The database is unavailable");
    const { release } = holdAnswer(server, "get", "/api/admin/knowledge");
    renderAdmin({ route: "/knowledge" });

    try {
      expect(await screen.findByText("Loading FAQ...")).toBeVisible();
    } finally {
      release();
    }

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(screen.queryByText("Loading FAQ...")).not.toBeInTheDocument();
  });

  it.each([
    ["is null", null],
    ["is a text", "Welcome"],
    ["is a list", []],
    ["has no list", {}],
  ])("shows an error, not an empty list, when a successful answer %s", async (_name, body) => {
    const { server } = createFakeServer({ knowledge: [walkIns] });
    server.use(http.get("/api/admin/knowledge", () => HttpResponse.json(body)));
    renderAdmin({ route: "/knowledge" });

    expect(await screen.findByText("The server sent a response the Admin could not read.")).toBeVisible();
    expect(await screen.findByRole("button", { name: "Save Business Info" })).toBeVisible();
    expect(screen.queryByText("Add your first customer question")).not.toBeInTheDocument();
  });

  it("changes the question and the answer in the editor and saves the new text", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Edit" }));

    await user.type(screen.getByDisplayValue("Do you take walk-ins?"), " Today?");
    await user.clear(screen.getByDisplayValue("Yes, on weekdays."));
    await user.type(screen.getByRole("textbox", { name: "Answer" }), "Yes, always.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Q&A updated")).toBeVisible();
    expect(await screen.findByRole("row", { name: /Do you take walk-ins\? Today\?.*Yes, always\./ })).toBeVisible();
    expect(requests).toContainEqual({
      method: "PUT",
      path: "/api/admin/knowledge/qa_1",
      query: {},
      body: { question: "Do you take walk-ins? Today?", answer: "Yes, always.", tags: ["visit"] },
    });
  });

  it("closes the editor when the edited question moves to another page", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await user.click(
      within(await screen.findByRole("row", { name: /Question 21/ })).getByRole("button", { name: "Edit" }),
    );

    // The list starts with the question updated last, so this one is on the first page from now on.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Q&A updated");
    await user.click(await screen.findByRole("button", { name: "Go to previous page" }));

    expect(await screen.findByRole("rowheader", { name: "Question 21" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("shows the previous page after the last question on a page is deleted", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Question 21");

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Q&A deleted")).toBeVisible();
    expect(await screen.findByText("1–20 of 20")).toBeVisible();
    expect(screen.getByText("Question 1")).toBeVisible();
    expect(screen.queryByText("Add your first customer question")).not.toBeInTheDocument();
  });

  it("shows the first page after a question is added on another one", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await screen.findByText("Question 21");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

    expect(await screen.findByText("Q&A added")).toBeVisible();
    expect(await screen.findByText("1–20 of 22")).toBeVisible();
    expect(screen.getByText("Do you offer refunds?")).toBeVisible();
  });

  it("shows a question added while the list was still loading", async () => {
    const { server } = createFakeServer({ knowledge: [walkIns] });
    const oldList = { items: [walkIns], pagination: { page: 1, limit: 20, total: 1 } };
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/admin/knowledge", () => isReleased.then(() => HttpResponse.json(oldList)), { once: true }),
    );
    const { user } = renderAdmin({ route: "/knowledge" });

    try {
      await user.click(await screen.findByRole("button", { name: "Add FAQ" }));
      const dialog = within(screen.getByRole("dialog"));
      await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
      await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
      const isAdded = waitForAnswer(server, "POST");
      await user.click(dialog.getByRole("button", { name: "Add FAQ" }));
      await isAdded;
    } finally {
      release();
    }

    expect(await screen.findByText("Q&A added")).toBeVisible();
    expect(await screen.findByText("Do you offer refunds?")).toBeVisible();
  });

  describe("with a question from the page Activity", () => {
    /** Follows the link of an unanswered question. */
    async function openPrefilled() {
      const { requests } = createFakeServer({ unansweredQuestions: [makeUnansweredQuestion()] });
      const admin = renderAdmin({ route: "/activity?days=7" });
      await admin.user.click(await screen.findByRole("link", { name: "Add an answer to: Do you ship to Canada?" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Add FAQ" }));
      return { ...admin, requests, dialog };
    }

    it("adds it, and has an empty form the next time", async () => {
      const { user, requests, dialog } = await openPrefilled();

      await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Yes.");
      await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

      expect(await screen.findByRole("row", { name: /Do you ship to Canada\?.*Yes\./ })).toBeVisible();
      expect(requests.find(({ method }) => method === "POST")?.body).toMatchObject({
        question: "Do you ship to Canada?",
        answer: "Yes.",
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Add FAQ" }));
      expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("");
    });

    it("does not open the dialog again when the page is shown again", async () => {
      const { user, back, dialog } = await openPrefilled();
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "Add FAQ" })).toHaveFocus();

      await user.click(screen.getByRole("link", { name: "Assistant" }));
      await screen.findByRole("textbox", { name: "Answers per day" });
      act(() => back());

      expect(await screen.findByRole("button", { name: "Add FAQ" })).toBeVisible();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it.each([[{ newFaqQuestion: "a".repeat(301) }], [{ newFaqQuestion: "" }], [{ newFaqQuestion: 7 }], ["text"]])(
    "opens no dialog for a state of the page that is not a question",
    async (state) => {
      createFakeServer();
      renderAdmin({ route: "/knowledge", state });

      expect(await screen.findByRole("button", { name: "Add FAQ" })).toBeVisible();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("keeps the Add FAQ dialog and its text when adding fails", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    failNext("POST", "/api/admin/knowledge", 500, "SERVER_ERROR", "The database is read-only");

    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

    await dialog.findByText("The database is read-only");
    expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue("Do you offer refunds?");
    expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("Within 30 days.");

    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));

    expect(await screen.findByRole("row", { name: /Do you offer refunds\?.*Within 30 days\./ })).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the Add FAQ dialog with its one Close button, and still has the text when it opens again", async () => {
    createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add FAQ" }));
    await user.type(screen.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add FAQ" }));

    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Do you offer refunds?");
  });

  it("keeps the editor and its text when saving an edited question fails", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.type(screen.getByRole("textbox", { name: "Answer" }), " Mornings only.");
    failNext("PUT", "/api/admin/knowledge/qa_1", 500, "SERVER_ERROR", "The database is read-only");

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("The database is read-only")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Yes, on weekdays. Mornings only.");
    expect(screen.queryByText("Q&A updated")).not.toBeInTheDocument();
  });

  it("names the question and answer fields of the editor for screen readers", async () => {
    createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });

    await user.click(await screen.findByRole("button", { name: "Edit" }));

    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Do you take walk-ins?");
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Yes, on weekdays.");
  });

  it("keeps the text of an edited question while another page is shown", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Question 2");
    await user.type(screen.getByRole("textbox", { name: "Answer" }), " By card too.");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    await screen.findByText("Question 21");
    expect(screen.queryByRole("textbox", { name: "Answer" })).not.toBeInTheDocument();
    const previousPage = screen.getByRole("button", { name: "Go to previous page" });
    await user.click(previousPage);

    expect(await screen.findByRole("textbox", { name: "Answer" })).toHaveValue(
      `${twentyOneQuestions[1]?.answer} By card too.`,
    );
    // Coming back into view is no reason to take the focus.
    expect(screen.getByRole("textbox", { name: "Question" })).not.toHaveFocus();
  });

  it("keeps the text of an edited question that moves to the next page when another one is added", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Question 20");
    await user.type(screen.getByRole("textbox", { name: "Question" }), " revised");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));
    await screen.findByText("1–20 of 22");
    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(await screen.findByRole("textbox", { name: "Question" })).toHaveValue("Question 20 revised");
  });

  it("keeps the text of an edited question when another one is edited too", async () => {
    createFakeServer({ knowledge: [walkIns, parking] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Do you take walk-ins?");
    await user.type(screen.getByRole("textbox", { name: "Answer" }), " Mornings only.");

    await openEditor(user, "Is there parking?");

    expect(screen.getByDisplayValue("Yes, on weekdays. Mornings only.")).toBeVisible();
    expect(screen.getByDisplayValue("Behind the building.")).toBeVisible();
  });

  it("keeps the text of an edited question when saving fails after another page was opened", async () => {
    const { server, failNext } = createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Question 2");
    await user.type(screen.getByRole("textbox", { name: "Question" }), " revised");
    failNext("PUT", "/api/admin/knowledge/qa_2", 500, "SERVER_ERROR", "The database is read-only");
    const { release } = holdAnswer(server, "put", "/api/admin/knowledge/qa_2");

    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
      await user.click(screen.getByRole("button", { name: "Go to next page" }));
      await screen.findByText("Question 21");
    } finally {
      release();
    }
    expect(await screen.findByText("The database is read-only")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Go to previous page" }));

    expect(await screen.findByRole("textbox", { name: "Question" })).toHaveValue("Question 2 revised");
  });

  it("keeps what is typed in the editor while its save is in progress", async () => {
    const { server, state } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Do you take walk-ins?");
    const { release } = holdAnswer(server, "put", "/api/admin/knowledge/qa_1");

    try {
      await user.type(screen.getByRole("textbox", { name: "Answer" }), " Mornings");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await user.type(screen.getByRole("textbox", { name: "Answer" }), " only.");
    } finally {
      release();
    }

    expect(await screen.findByText("Q&A updated")).toBeVisible();
    expect(state.knowledge[0]?.answer).toBe("Yes, on weekdays. Mornings");
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Yes, on weekdays. Mornings only.");
  });

  it.each(["Cancel", "Save"])("moves the focus into the editor, and back to Edit after %s", async (button) => {
    createFakeServer({ knowledge: [walkIns, parking] });
    const { user } = renderAdmin({ route: "/knowledge" });

    await openEditor(user, "Is there parking?");
    expect(screen.getByRole("textbox", { name: "Question" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: button }));

    await waitFor(() => {
      const row = within(screen.getByRole("rowheader", { name: "Is there parking?" }).closest("tr")!);
      expect(row.getByRole("button", { name: "Edit" })).toHaveFocus();
    });
  });

  it("does not take the focus when a question that was saved on another page comes into view", async () => {
    createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Go to next page" }));
    await openEditor(user, "Question 21");
    // The list starts with the question updated last, so this one is on the first page from now on.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Q&A updated");
    await screen.findByText("Question 20");
    expect(document.body).toHaveFocus();

    // Unlike a real click, this leaves the focus where it is. A browser also drops it when the button gets disabled.
    fireEvent.click(screen.getByRole("button", { name: "Go to previous page" }));

    expect(await screen.findByRole("rowheader", { name: "Question 21" })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.body).toHaveFocus();
  });

  it("leaves the focus where the merchant has moved it while an edited question is saved", async () => {
    const { server } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const phone = await screen.findByRole("textbox", { name: "Phone" });
    await openEditor(user, "Do you take walk-ins?");
    const { release } = holdAnswer(server, "put", "/api/admin/knowledge/qa_1");

    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
      await user.click(phone);
    } finally {
      release();
    }

    expect(await screen.findByRole("button", { name: "Edit" })).toBeVisible();
    expect(phone).toHaveFocus();
  });

  it("shows no earlier error of the page in the Add FAQ dialog", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    failNext("DELETE", "/api/admin/knowledge/qa_1", 500, "SERVER_ERROR", "The database is read-only");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await screen.findByText("The database is read-only");

    await user.click(screen.getByRole("button", { name: "Add FAQ" }));

    expect(within(screen.getByRole("dialog")).queryByText("The database is read-only")).not.toBeInTheDocument();
  });

  it("deletes a question once when Delete is clicked twice", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns, parking] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = within(await screen.findByRole("row", { name: /Is there parking\?/ }));

    await user.dblClick(row.getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Q&A deleted")).toBeVisible();
    expect(requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
  });

  it("adds a question once when Add FAQ is clicked twice", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");

    await user.dblClick(dialog.getByRole("button", { name: "Add FAQ" }));

    expect(await screen.findByText("Q&A added")).toBeVisible();
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(1);
  });

  it("saves an edited question once when Save is clicked twice", async () => {
    const { requests } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Do you take walk-ins?");

    await user.dblClick(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Q&A updated")).toBeVisible();
    expect(requests.filter((request) => request.method === "PUT")).toHaveLength(1);
  });

  it("cannot cancel the editor while its save is in progress, only before and after", async () => {
    const { server, failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await openEditor(user, "Do you take walk-ins?");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    failNext("PUT", "/api/admin/knowledge/qa_1", 500, "SERVER_ERROR", "The database is read-only");
    const { release } = holdAnswer(server, "put", "/api/admin/knowledge/qa_1");

    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
      // Closed now, the editor would open again with the text from before the save.
      await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled());
    } finally {
      release();
    }

    await screen.findByText("The database is read-only");
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled());
  });

  it("cannot edit a question that is being deleted, also after coming back to the page", async () => {
    const { server } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    const { release } = holdAnswer(server, "delete", "/api/admin/knowledge/qa_1");

    try {
      await user.click(await screen.findByRole("button", { name: "Delete" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled());

      await user.click(screen.getByRole("link", { name: "Website Widget" }));
      await screen.findByRole("heading", { name: "Install widget" });
      await user.click(screen.getByRole("link", { name: "Business Knowledge" }));
      expect(await screen.findByRole("button", { name: "Edit" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    } finally {
      release();
    }

    expect(await screen.findByText("Q&A deleted")).toBeVisible();
    expect(await screen.findByText("Add your first customer question")).toBeVisible();
  });

  it("forgets the text of an edited question that is deleted", async () => {
    const { state } = createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    const row = within(await screen.findByRole("row", { name: /^Question 2 / }));
    const edit = row.getByRole("button", { name: "Edit" });

    fireEvent.click(row.getByRole("button", { name: "Delete" }));
    // Right after it, before the button is disabled.
    fireEvent.click(edit);
    expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("Question 2");
    await screen.findByText("Q&A deleted");
    expect(screen.queryByRole("textbox", { name: "Question" })).not.toBeInTheDocument();

    // The same question once more, which shows whether its text is still there.
    state.knowledge = twentyOneQuestions;
    await user.click(within(screen.getByRole("row", { name: /^Question 3 / })).getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("rowheader", { name: "Question 2" })).toBeVisible();
  });

  it("does not take the focus when a question comes into view that was edited further during its save", async () => {
    const { server } = createFakeServer({ knowledge: twentyOneQuestions });
    const { user } = renderAdmin({ route: "/knowledge" });
    // The first one, which stays on the first page when it is saved.
    await openEditor(user, "Question 1");
    const { release } = holdAnswer(server, "put", "/api/admin/knowledge/qa_1");
    try {
      await user.click(screen.getByRole("button", { name: "Save" }));
      await user.type(screen.getByRole("textbox", { name: "Answer" }), " By card too.");
    } finally {
      release();
    }
    await screen.findByText("Q&A updated");

    // Unlike a real click, this leaves the focus where it is, on a field that then goes away.
    fireEvent.click(screen.getByRole("button", { name: "Go to next page" }));
    await screen.findByText("Question 21");
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Go to previous page" }));

    expect(await screen.findByRole("textbox", { name: "Question" })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.body).toHaveFocus();
  });

  it("does not announce the editor as the heading of its row", async () => {
    createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });

    await openEditor(user, "Do you take walk-ins?");

    expect(screen.getByRole("textbox", { name: "Question" })).toBeVisible();
    expect(screen.queryByRole("rowheader")).not.toBeInTheDocument();
  });

  it("shows no error of an earlier attempt when the Add FAQ dialog is opened again", async () => {
    const { failNext } = createFakeServer({ knowledge: [walkIns] });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.click(await screen.findByRole("button", { name: "Add FAQ" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Question" }), "Do you offer refunds?");
    await user.type(dialog.getByRole("textbox", { name: "Answer" }), "Within 30 days.");
    failNext("POST", "/api/admin/knowledge", 500, "SERVER_ERROR", "The database is read-only");
    await user.click(dialog.getByRole("button", { name: "Add FAQ" }));
    await dialog.findByText("The database is read-only");

    await user.click(dialog.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Add FAQ" }));

    const reopened = within(screen.getByRole("dialog"));
    expect(reopened.queryByText("The database is read-only")).not.toBeInTheDocument();
    expect(reopened.getByRole("textbox", { name: "Question" })).toHaveValue("Do you offer refunds?");
  });
});
