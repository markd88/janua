import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeServer,
  makeJobKind,
  makeLead,
  makeModelStatus,
  makeSource,
  type RecordedRequest,
} from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const MODEL = "/api/admin/model-status";
const JOBS = "/api/admin/jobs";
const SOURCES = "/api/admin/knowledge-sources";
const DELIVERIES = "/api/admin/leads/failed-deliveries";

const REASON = "Webhook delivery failed: HTTP 404";
const failedLead = makeLead({ id: "lead_7", notificationStatus: "failed", lastNotifyError: REASON });
const tried = { lead_7: { attempts: 5, lastAttemptAt: "2026-12-25T10:00:00.000Z" } };

/** Counted since December 23, and timed since December 24. */
function countedStatus() {
  const numbers: Record<string, [failures: number, averageCompleteMs: number | null]> = {
    "2026-12-23": [2, null],
    "2026-12-24": [0, 12_345],
    "2026-12-25": [3, 9_100],
  };
  return makeModelStatus({
    countedSince: "2026-12-23",
    timedSince: "2026-12-24",
    failures: { total: 5, timeout: 0, refused: 0, unreachable: 3, other: 0, unknown: 2 },
    firstToken: { count: 20, averageMs: 4_875, halfWithinMs: 1_000, mostWithinMs: 3_000 },
    complete: { count: 20, averageMs: 9_100, halfWithinMs: 8_000, mostWithinMs: null },
    days: makeModelStatus().days.map(({ day }) => {
      const [failures, averageCompleteMs] = numbers[day] ?? [null, null];
      return { day, failures, averageCompleteMs };
    }),
  });
}

const findPanel = (name: string) => screen.findByRole("region", { name });
const requestsTo = (requests: RecordedRequest[], path: string) => requests.filter((request) => request.path === path);

// A day of another year is written with the year.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00Z") }));

describe("the model", () => {
  it("shows how often it failed, why, and how long answers take", async () => {
    createFakeServer({ modelStatus: countedStatus() });
    renderAdmin({ route: "/system" });

    const model = within(await findPanel("Model"));
    expect(
      await model.findByText(/^3 × The model service could not be reached\. Check that it runs, and its address\./),
    ).toBeVisible();
    expect(model.getByText(/^2 × The reason is not known\./)).toBeVisible();
    expect(model.queryByText(/Refused by the model service/)).not.toBeInTheDocument();
    expect(model.getByRole("row", { name: "First words 1 s 3 s 4.9 s" })).toBeVisible();
    expect(model.getByText(/A reply that turns a question away counts too\./)).toBeVisible();
    expect(model.getByRole("row", { name: "Complete answer 8 s over 60 s 9.1 s" })).toBeVisible();
    expect(model.getByText(/^One message can cause several failed requests\. Those that prepare texts/)).toBeVisible();
    expect(model.getByText(/rounded up to 1, 2, 3, 5, 8, 13, 20, 30 or 60 seconds/)).toBeVisible();
    expect(model.getByText(/^Days are in UTC/)).toBeVisible();
    expect(
      model.getByText("The first day with numbers is Dec 23. Nothing is known about the days before it."),
    ).toBeVisible();
    expect(model.getByText("Times are recorded since Dec 24.")).toBeVisible();
  });

  it("does not take a day without a number for one without failures", async () => {
    createFakeServer({ modelStatus: countedStatus() });
    const { user } = renderAdmin({ route: "/system" });

    const failures = await screen.findByRole("figure", { name: "Failed requests per day" });
    await user.click(within(failures).getByText("Show the numbers"));
    expect(within(failures).getByRole("row", { name: "Dec 22 Not known" })).toBeVisible();
    expect(within(failures).getByRole("row", { name: "Dec 24 0" })).toBeVisible();

    const times = screen.getByRole("figure", { name: "Average seconds to a complete answer" });
    await user.click(within(times).getByText("Show the numbers"));
    expect(within(times).getByRole("row", { name: "Dec 23 No answer timed" })).toBeVisible();
    expect(within(times).getByRole("row", { name: "Dec 24 12 s" })).toBeVisible();
    expect(within(times).getByText("On grey days, no answer was timed.")).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: "Average seconds to a complete answer, Nov 26 to Dec 25: 9.1 s over the period, at most 12 s on a day.",
      }),
    ).toBeVisible();
  });

  it.each([
    ["2026-12-23", "No request has failed since Dec 23."],
    ["2026-11-26", "No request has failed in this period."],
  ])("says that nothing has failed only as far as that is known: %s", async (countedSince, text) => {
    createFakeServer({ modelStatus: makeModelStatus({ countedSince }) });
    renderAdmin({ route: "/system" });

    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.getByText("No answer was timed in this period.")).toBeVisible();
  });

  it("says so when nothing was ever counted", async () => {
    createFakeServer();
    renderAdmin({ route: "/system" });

    expect(await screen.findByText("No answers yet")).toBeVisible();
    expect(screen.queryByText(/No request has failed/)).not.toBeInTheDocument();
    expect(screen.queryByText("Failed requests")).not.toBeInTheDocument();
  });

  it("asks for the period that was chosen, and keeps it in the address", async () => {
    const { requests } = createFakeServer({ modelStatus: countedStatus() });
    const { user, address } = renderAdmin({ route: "/system" });
    await screen.findByText(/^3 ×/);

    await user.click(screen.getByRole("button", { name: "7 days" }));

    await waitFor(() => expect(requestsTo(requests, MODEL).map(({ query }) => query.days)).toEqual(["30", "7"]));
    expect(address()).toBe("/system?days=7");
  });

  it("does not show an answer without its reasons", async () => {
    createFakeServer({ modelStatus: { ...countedStatus(), failures: undefined as never } });
    renderAdmin({ route: "/system" });

    const model = within(await findPanel("Model"));
    expect(await model.findByText("The server sent a response the Admin could not read.")).toBeVisible();
  });
});

describe("the background work", () => {
  it("says what waits, what is tried again and for how long", async () => {
    createFakeServer({
      jobKinds: [
        makeJobKind({ isRunning: true, waiting: 2, retrying: 1, oldestWaitMs: 5 * 60_000 + 59_000 }),
        makeJobKind({ kind: "source_read" }),
        makeJobKind({ kind: "embedding", retrying: 1200, oldestWaitMs: 59_000 }),
      ],
    });
    renderAdmin({ route: "/system" });

    const panel = within(await findPanel("Background work"));
    expect(await panel.findByRole("row", { name: "Leads to send Running 2 1 5 minutes" })).toBeVisible();
    expect(panel.getByRole("row", { name: "Websites to read Idle 0 0 –" })).toBeVisible();
    expect(
      panel.getByRole("row", { name: "Texts to prepare for the search by meaning Idle 0 1,200 less than a minute" }),
    ).toBeVisible();
    expect(panel.queryByText("Nothing is waiting.")).not.toBeInTheDocument();
    expect(panel.getByText("Janua tries again by itself what has not worked yet.")).toBeVisible();
  });

  it.each([
    [60_000, "1 minute"],
    [59 * 60_000, "59 minutes"],
    [60 * 60_000, "1 hour"],
    [(4 * 60 - 1) * 60_000, "3 hours"],
    [24 * 60 * 60_000, "1 day"],
    [71 * 60 * 60_000, "2 days"],
  ])("writes a wait of %i ms as %s", async (oldestWaitMs, text) => {
    createFakeServer({ jobKinds: [makeJobKind({ waiting: 1, oldestWaitMs })] });
    renderAdmin({ route: "/system" });

    expect(await screen.findByRole("row", { name: `Leads to send Idle 1 0 ${text}` })).toBeVisible();
  });

  it("says that nothing is waiting", async () => {
    createFakeServer();
    renderAdmin({ route: "/system" });

    expect(await screen.findByText("Nothing is waiting.")).toBeVisible();
    expect(screen.queryByText(/Janua tries again/)).not.toBeInTheDocument();
  });
});

describe("the website readings", () => {
  const website = (overrides: Parameters<typeof makeSource>[0]) =>
    makeSource({ type: "website", passageCount: 0, url: `https://${overrides?.name}/`, ...overrides });

  it("shows when each was read, and why the last reading failed", async () => {
    createFakeServer({
      sources: [
        website({ id: "a", name: "ready.example", passageCount: 9, pagesRead: 3, pagesFound: 3 }),
        website({
          ...{ id: "b", name: "old.example", passageCount: 9, warnings: ["The last re-crawl failed: Not found"] },
          readFailure: "Not found",
        }),
        website({ id: "c", name: "failed.example", status: "failed", error: "No answer", readFailure: "No answer" }),
        website({ id: "d", name: "busy.example", status: "reading", pagesRead: 3, pagesFound: 20 }),
        website({ id: "e", name: "next.example", status: "waiting" }),
        makeSource({ id: "f", name: "Price list" }),
      ],
    });
    renderAdmin({ route: "/system" });

    const panel = within(await findPanel("Website readings"));
    const row = async (name: string) => {
      const cells = within((await panel.findByRole("rowheader", { name })).closest("tr")!).getAllByRole("cell");
      return cells.map((cell) => cell.textContent);
    };
    expect(await row("ready.example")).toEqual(["Ready", expect.stringMatching(/^Jan 1/), "None"]);
    expect(await row("old.example")).toEqual(["Ready", expect.stringMatching(/^Jan 1/), "Not found"]);
    expect(await row("failed.example")).toEqual(["Failed", "Never", "No answer"]);
    // The failure of the reading before is forgotten once the next one is queued.
    expect(await row("busy.example")).toEqual(["Reading 3 of 20", "Never", "–"]);
    expect(await row("next.example")).toEqual(["Waiting", "Never", "–"]);
    expect(panel.queryByText("Price list")).not.toBeInTheDocument();
    expect(panel.getByRole("link", { name: "Read a website again under Business Knowledge" })).toHaveAttribute(
      "href",
      "/knowledge",
    );
  });

  it("shows the warnings of a website, but not its failure twice", async () => {
    const refused = "Search by meaning is off for this source: the model service refused the request (401)";
    createFakeServer({
      sources: [
        website({
          name: "shop.example",
          passageCount: 9,
          warnings: [refused, "The last re-crawl failed: Not found"],
          readFailure: "Not found",
        }),
      ],
    });
    renderAdmin({ route: "/system" });

    expect(await screen.findByText(refused)).toBeVisible();
    expect(screen.getAllByText(/Not found/)).toHaveLength(1);
  });

  it("says where to add one when there is none", async () => {
    createFakeServer({ sources: [makeSource()] });
    renderAdmin({ route: "/system" });

    expect(await screen.findByText("No websites")).toBeVisible();
  });
});

describe("the leads that could not be sent", () => {
  const findButton = () => screen.findByRole("button", { name: "Send again: Ada Park" });

  it("says why, how often and when", async () => {
    createFakeServer({ leads: [failedLead, makeLead({ id: "lead_8", name: "Ben Ortiz" })], deliveryAttempts: tried });
    renderAdmin({ route: "/system" });

    const row = within((await findButton()).closest("tr")!);
    expect(row.getByRole("rowheader", { name: "Ada Park" })).toBeVisible();
    // A visitor typed it, perhaps from right to left.
    expect(row.getByRole("rowheader", { name: "Ada Park" })).toHaveAttribute("dir", "auto");
    expect(row.getByRole("cell", { name: REASON })).toBeVisible();
    expect(row.getByRole("cell", { name: "5" })).toBeVisible();
    expect(row.getByRole("cell", { name: /^Dec 25/ })).toBeVisible();
    expect(screen.queryByText("Ben Ortiz")).not.toBeInTheDocument();
  });

  it("sends one again, which then leaves the list", async () => {
    const { requests } = createFakeServer({
      ...{ leads: [failedLead], deliveryAttempts: tried, notificationKind: "slack" },
    });
    const { user } = renderAdmin({ route: "/system" });

    await user.click(await findButton());

    expect(await screen.findByText("Notification sent")).toBeVisible();
    expect(await screen.findByText("No failed deliveries")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Leads that could not be sent" })).toHaveFocus();
    expect(requestsTo(requests, "/api/admin/leads/lead_7/notify")).toHaveLength(1);
  });

  it("takes a lead that was sent off the list also when the list cannot be loaded again", async () => {
    const { failNext } = createFakeServer({ leads: [failedLead], notificationKind: "slack" });
    const { user } = renderAdmin({ route: "/system" });
    const button = await findButton();
    failNext("GET", DELIVERIES, 500, "SERVER_ERROR", "No deliveries");

    await user.click(button);

    expect(await screen.findByText("No deliveries")).toBeVisible();
    expect(button).not.toBeInTheDocument();
  });

  it("keeps one that failed again, with its new attempt", async () => {
    createFakeServer({
      ...{ leads: [failedLead], deliveryAttempts: tried, notificationKind: "slack" },
      deliveryError: "Webhook delivery failed: ETIMEDOUT",
    });
    const { user } = renderAdmin({ route: "/system" });
    const button = await findButton();

    await user.click(button);

    expect(await screen.findByText("The notification failed again")).toBeVisible();
    expect(await screen.findByRole("cell", { name: "Webhook delivery failed: ETIMEDOUT" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "6" })).toBeVisible();
    // In the row, where it stays when the toast has gone.
    expect(screen.getByText("It failed again.")).toBeVisible();
    expect(button).toHaveFocus();
  });

  it("is sent once when Send again is clicked twice, and says that it is on its way", async () => {
    const { server, requests } = createFakeServer({ leads: [failedLead], notificationKind: "slack" });
    const { release } = holdAnswer(server, "post", "/api/admin/leads/lead_7/notify");
    const { user } = renderAdmin({ route: "/system" });
    const button = await findButton();

    try {
      await user.dblClick(button);
      expect(await screen.findByText("Sending...")).toBeVisible();
      expect(button).toHaveAttribute("aria-disabled", "true");
      await user.click(button);
    } finally {
      release();
    }

    expect(await screen.findByText("No failed deliveries")).toBeVisible();
    expect(requestsTo(requests, "/api/admin/leads/lead_7/notify")).toHaveLength(1);
  });

  it("says at the lead why it cannot be sent when no address is set", async () => {
    createFakeServer({ leads: [failedLead], notificationKind: "none" });
    const { user } = renderAdmin({ route: "/system" });

    await user.click(await findButton());

    const panel = within(await findPanel("Leads that could not be sent"));
    expect(await panel.findByRole("alert")).toHaveTextContent("Lead notifications are not set up");
    // Not in the error bar as well.
    expect(screen.getAllByText("Lead notifications are not set up")).toHaveLength(1);
    expect(panel.getByText(/Check the address under Notifications/)).toBeVisible();
    expect(await findButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("says at the lead that it is already being sent, for example from another tab", async () => {
    const { failNext } = createFakeServer({ leads: [failedLead], notificationKind: "slack" });
    failNext(
      ...(["POST", "/api/admin/leads/lead_7/notify", 409, "CONFLICT"] as const),
      "The notification about this lead is being sent",
    );
    const { user } = renderAdmin({ route: "/system" });

    await user.click(await findButton());

    const row = within((await findButton()).closest("tr")!);
    expect(await row.findByRole("alert")).toHaveTextContent("The notification about this lead is being sent");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(row.queryByText("It failed again.")).not.toBeInTheDocument();
    expect(await findButton()).toHaveAttribute("aria-disabled", "false");
  });

  it('says "Not known" for a lead from before', async () => {
    createFakeServer({ leads: [{ ...failedLead, lastNotifyError: undefined }] });
    renderAdmin({ route: "/system" });

    const row = within((await findButton()).closest("tr")!);
    expect(row.getAllByRole("cell", { name: "Not known" })).toHaveLength(2);
    expect(row.getByRole("cell", { name: "The reason is not known" })).toBeVisible();
  });

  it("never shows the address for leads", async () => {
    const { requests } = createFakeServer({
      ...{ leads: [failedLead], notificationKind: "slack", webhookHint: "hooks.slack.com/…abcd" },
    });
    renderAdmin({ route: "/system" });

    await findButton();
    expect(document.body.innerHTML).not.toMatch(/hooks\.slack|abcd/);
    expect(requestsTo(requests, "/api/admin/lead-notifications")).toEqual([]);
  });

  it("has 10 on a page, and does not call the list empty while another page is left", async () => {
    const leads = Array.from({ length: 11 }, (_, index) => ({
      ...failedLead,
      id: `l_${index}`,
      name: `Lead ${index}`,
    }));
    const { server } = createFakeServer({ leads, notificationKind: "slack" });
    const { user } = renderAdmin({ route: "/system" });
    await screen.findByText("Lead 9");
    expect(screen.queryByText("Lead 10")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    const button = await screen.findByRole("button", { name: "Send again: Lead 10" });
    const { release } = holdAnswer(server, "get", DELIVERIES);

    try {
      await user.click(button);
      await waitFor(() => expect(button).not.toBeInTheDocument());
      expect(screen.queryByText("No failed deliveries")).not.toBeInTheDocument();
    } finally {
      release();
    }
    expect(await screen.findByText("Lead 9")).toBeVisible();
  });
});

describe("the page System", () => {
  const panels = [
    ["Model", MODEL, "No answers yet"],
    ["Background work", JOBS, "Nothing is waiting."],
    ["Website readings", SOURCES, "No websites"],
    ["Leads that could not be sent", DELIVERIES, "No failed deliveries"],
  ] as const;

  it.each(panels)("keeps the other panels when one fails: %s", async (name, path, emptyText) => {
    const { failNext } = createFakeServer();
    failNext("GET", path, 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin({ route: "/system" });

    const panel = within(await findPanel(name));
    expect(await panel.findByRole("alert")).toHaveTextContent("The database is unavailable");
    expect(screen.getAllByText("The database is unavailable")).toHaveLength(1);
    expect(panel.queryByText(emptyText)).not.toBeInTheDocument();
    for (const [, , text] of panels) if (text !== emptyText) expect(await screen.findByText(text)).toBeVisible();

    await user.click(panel.getByRole("button", { name: "Try again" }));

    expect(await panel.findByText(emptyText)).toBeVisible();
    expect(screen.getByRole("heading", { name })).toHaveFocus();
  });

  it("says nothing of the kind while it loads", async () => {
    const { server } = createFakeServer();
    const held = panels.map(([, path]) => holdAnswer(server, "get", path));
    renderAdmin({ route: "/system" });

    try {
      expect(await screen.findAllByText("Loading...")).toHaveLength(4);
      for (const [, , text] of panels) expect(screen.queryByText(text)).not.toBeInTheDocument();
    } finally {
      for (const { release } of held) release();
    }
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
  });

  it("asks for all but the model again every 15 seconds, and not while the browser tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state, requests, failNext } = createFakeServer();
    renderAdmin({ route: "/system" });
    for (const [, , text] of panels) await screen.findByText(text);
    const counts = () => panels.map(([, path]) => requestsTo(requests, path).length);
    expect(counts()).toEqual([1, 1, 1, 1]);
    state.leads = [failedLead];
    failNext("GET", JOBS, 500, "SERVER_ERROR", "No queue");

    await vi.advanceTimersByTimeAsync(15_000);
    expect(await screen.findByText("Ada Park")).toBeVisible();
    // Under the message, what was there before.
    expect(await screen.findByText("No queue")).toBeVisible();
    expect(screen.getByText("Nothing is waiting.")).toBeVisible();
    expect(counts()).toEqual([1, 2, 2, 2]);

    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(counts()).toEqual([1, 2, 2, 2]);

    visibility.mockReturnValue("visible");
    await vi.advanceTimersByTimeAsync(15_000);
    await waitFor(() => expect(screen.queryByText("No queue")).not.toBeInTheDocument());
    expect(counts()).toEqual([1, 3, 3, 3]);
  });
});
