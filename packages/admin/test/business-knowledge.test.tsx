import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { advanceClockTo } from "./fake-clock.js";
import { createFakeServer, makeBusinessInfo, makeQaPair, type RecordedRequest } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

const saves = (requests: RecordedRequest[]) =>
  requests.filter((request) => request.method === "PUT" && request.path === "/api/admin/business-info");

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

  it.todo("keeps what is typed while a save is in progress, and saves that too");
  it.todo("saves an edit when the merchant leaves the page before auto-save runs");
  it.todo("saves once when Save Business Info is clicked and that save takes longer than the auto-save delay");
  it.todo("does not offer an empty form that would overwrite the stored info when loading failed");
  it.todo("saves nothing on load when a custom field has spaces around its value");
});

describe("the FAQ", () => {
  const walkIns = makeQaPair({
    id: "qa_1",
    question: "Do you take walk-ins?",
    answer: "Yes, on weekdays.",
    tags: ["visit"],
  });
  const parking = makeQaPair({ id: "qa_2", question: "Is there parking?", answer: "Behind the building." });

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
    const knowledge = Array.from({ length: 21 }, (_, index) =>
      makeQaPair({
        id: `qa_${index + 1}`,
        question: `Question ${index + 1}`,
        updatedAt: new Date(Date.UTC(2026, 0, 31 - index)).toISOString(),
      }),
    );
    const { requests } = createFakeServer({ knowledge });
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

    expect(await screen.findByText("The database is read-only")).toBeVisible();
    expect(screen.queryByText("Q&A added")).not.toBeInTheDocument();
  });

  // Saves the text as it was: changing it does not work yet, see the first todo below.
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

  it.todo("changes the question and the answer in the editor and saves the new text");
  it.todo("shows the previous page after the last question on a page is deleted");
  it.todo("keeps the Add FAQ dialog and its text when adding fails");
  it.todo("keeps the editor and its text when saving an edited question fails");
  it.todo("names the question and answer fields of the editor for screen readers");
});
