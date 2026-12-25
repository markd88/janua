import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDay, utcNote } from "../src/lib/format-day.js";
import { createFakeServer, makeInsights, makeLead, makeUnansweredQuestion } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const INSIGHTS = "/api/admin/insights";
const QUESTIONS = "/api/admin/unanswered-questions";

/** Counted since December 23: 12, 0 and 30 conversations. */
function countedInsights() {
  const counts: Record<string, [conversations: number, newLeads: number]> = {
    "2026-12-23": [12, 2],
    "2026-12-24": [0, 0],
    "2026-12-25": [30, 4],
  };
  return makeInsights({
    countedSince: "2026-12-23",
    totals: { conversations: 42, newLeads: 6, leadFormsShown: 11 },
    days: makeInsights().days.map(({ day }) => {
      const [conversations, newLeads] = counts[day] ?? [null, null];
      return { day, conversations, newLeads };
    }),
    matchedSince: "2026-12-24",
    topMatches: [
      { kind: "page", label: "Parking", url: "https://shop.example/parking", count: 9 },
      { kind: "faq", label: "Do you take walk-ins?", url: null, count: 4 },
      { kind: "text", label: "Price list", url: null, count: 1 },
    ],
  });
}

const findPanel = (name: string) => screen.findByRole("region", { name });
const periods = (requests: { path: string; query: Record<string, string> }[]) =>
  requests.filter(({ path }) => path === INSIGHTS).map(({ query }) => query.days);

// A day of another year is written with the year.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00Z") }));

afterEach(() => vi.unstubAllEnvs());

describe("the page Activity", () => {
  it("shows the numbers and since when they are counted", async () => {
    createFakeServer({ insights: countedInsights() });
    renderAdmin({ route: "/activity" });

    const usage = await findPanel("Conversations and leads");
    expect(await within(usage).findByText("42")).toBeVisible();
    expect(within(usage).getByText("6")).toBeVisible();
    expect(within(await findPanel("Lead form")).getByText("11")).toBeVisible();
    expect(
      screen.getByText("The first day with numbers is Dec 23. Nothing is known about the days before it."),
    ).toBeVisible();
    expect(screen.getByText(/^Days are in UTC/)).toBeVisible();
  });

  it("says nothing of a first day when the whole period is counted", async () => {
    createFakeServer({ insights: { ...countedInsights(), countedSince: "2026-11-26", matchedSince: "2026-11-26" } });
    renderAdmin({ route: "/activity" });

    await screen.findByText("42");
    expect(screen.queryByText(/The first day with numbers/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Counted since/)).not.toBeInTheDocument();
  });

  it('does not say "0" for days before the first count', async () => {
    createFakeServer({ insights: countedInsights() });
    const { user } = renderAdmin({ route: "/activity" });
    const chart = await screen.findByRole("figure", { name: "Conversations per day" });

    await user.click(within(chart).getByText("Show the numbers"));

    expect(within(chart).getByRole("row", { name: "Dec 22 Not known" })).toBeVisible();
    expect(within(chart).getByRole("row", { name: "Dec 23 12" })).toBeVisible();
    expect(within(chart).getByRole("row", { name: "Dec 24 0" })).toBeVisible();
    expect(within(chart).getByText("Grey days are not known.")).toBeVisible();
  });

  it("draws a day that is not known apart from a day without any", async () => {
    createFakeServer({ insights: countedInsights() });
    renderAdmin({ route: "/activity" });
    const chart = within(await screen.findByRole("figure", { name: "Conversations per day" }));
    // The first shape of a day only catches the pointer.
    const barOf = (title: string) => chart.getByText(title).parentElement!.querySelector("rect:last-of-type")!;

    const unknown = barOf("Dec 22: Not known");
    expect(unknown).toHaveAttribute("height", "100");
    expect(barOf("Dec 24: 0")).toHaveAttribute("height", "0");
    // As high as the highest day, so the colour has to tell them apart.
    const highest = barOf("Dec 25: 30");
    expect(highest).toHaveAttribute("height", "100");
    expect(unknown.getAttribute("class")).not.toBe(highest.getAttribute("class"));
  });

  it("shows more leads than forms", async () => {
    const insights = countedInsights();
    createFakeServer({
      insights: { ...insights, totals: { conversations: 5, newLeads: 2, leadFormsShown: 0 } },
    });
    renderAdmin({ route: "/activity" });

    const panel = within(await findPanel("Lead form"));
    expect(await panel.findByText("2")).toBeVisible();
    expect(panel.getByText("0")).toBeVisible();
    expect(panel.getByText(/So there can be more leads than forms\.$/)).toBeVisible();
    expect(panel.queryByText("The form has not come up in this period")).not.toBeInTheDocument();
  });

  it("describes a chart in a sentence", async () => {
    createFakeServer({ insights: countedInsights() });
    renderAdmin({ route: "/activity" });

    expect(
      await screen.findByRole("img", {
        name: "Conversations per day, Nov 26 to Dec 25: 42 in all, at most 30 on a day.",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "New leads per day, Nov 26 to Dec 25: 6 in all, at most 4 on a day." }),
    ).toBeVisible();
  });

  it("asks for the period that was chosen, and keeps it in the address", async () => {
    const { requests } = createFakeServer({ insights: countedInsights() });
    const { user, address } = renderAdmin({ route: "/activity?other=1" });
    await screen.findByText("42");
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "7 days" }));

    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(periods(requests)).toEqual(["30", "7"]));
    expect(address()).toBe("/activity?other=1&days=7");
    expect(screen.getByText("42")).toBeVisible();
  });

  it("has the period of the address", async () => {
    const { requests } = createFakeServer();
    renderAdmin({ route: "/activity?days=90" });
    await waitFor(() => expect(periods(requests)).toEqual(["90"]));
  });

  it.each(["8", "", "7.0", "constructor"])("has 30 days for %j in the address", async (days) => {
    const { requests } = createFakeServer();
    renderAdmin({ route: `/activity?days=${days}` });

    await waitFor(() => expect(periods(requests)).toEqual(["30"]));
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the other panels when one fails", async () => {
    const { failNext } = createFakeServer({ unansweredQuestions: [makeUnansweredQuestion()] });
    failNext("GET", INSIGHTS, 500, "SERVER_ERROR", "No numbers");
    const { user } = renderAdmin({ route: "/activity" });

    expect(await screen.findByText("Do you ship to Canada?")).toBeVisible();
    // The three panels that share the request each say so, and nothing else does.
    expect(await screen.findAllByText("No numbers")).toHaveLength(3);
    expect(screen.queryByText("No conversations yet")).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    await waitFor(() => expect(screen.queryByText("No numbers")).not.toBeInTheDocument());
    expect(await screen.findByText("No conversations yet")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Conversations and leads" })).toHaveFocus();
  });

  it("leaves no message in the error bar, which other pages would show", async () => {
    const { failNext } = createFakeServer({ leads: [makeLead()] });
    const { user } = renderAdmin({ route: "/activity" });
    // No other request is left whose success would clear the error bar.
    await screen.findByText("No conversations yet");
    await screen.findByText("No open questions");
    await screen.findByText(/^Version/);
    await screen.findByRole("link", { name: "Lead Inbox, 1 new" });
    failNext("GET", INSIGHTS, 500, "SERVER_ERROR", "No numbers");
    window.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findAllByText("No numbers")).toHaveLength(3);

    // This page sends no request.
    await user.click(screen.getByRole("link", { name: "Backup" }));

    expect(await screen.findByRole("link", { name: "Download backup" })).toBeVisible();
    expect(screen.queryByText("No numbers")).not.toBeInTheDocument();
  });

  it("keeps the numbers on the page while those of another period load", async () => {
    const { server, state } = createFakeServer({ insights: countedInsights() });
    const { user } = renderAdmin({ route: "/activity" });
    await screen.findByText("42");
    state.insights = { ...state.insights, totals: { ...state.insights.totals, conversations: 7 } };
    const { release } = holdAnswer(server, "get", INSIGHTS);

    try {
      await user.click(screen.getByRole("button", { name: "7 days" }));
      expect(screen.getByText("42").closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
    } finally {
      release();
    }

    expect((await screen.findByText("7")).closest("[aria-busy]")).toHaveAttribute("aria-busy", "false");
  });

  it("keeps the numbers when the questions fail, and loads them again", async () => {
    const { failNext } = createFakeServer({
      insights: countedInsights(),
      unansweredQuestions: [makeUnansweredQuestion()],
    });
    failNext("GET", QUESTIONS, 500, "SERVER_ERROR", "No questions");
    const { user } = renderAdmin({ route: "/activity" });

    expect(await screen.findByText("42")).toBeVisible();
    // Not in the error bar as well.
    expect(await screen.findAllByText("No questions")).toHaveLength(1);
    expect(screen.queryByText("No open questions")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Do you ship to Canada?")).toBeVisible();
    expect(screen.queryByText("No questions")).not.toBeInTheDocument();
  });

  it("keeps the numbers on the page when loading them again fails", async () => {
    const { failNext } = createFakeServer({ insights: countedInsights() });
    renderAdmin({ route: "/activity" });
    await screen.findByText("42");
    failNext("GET", INSIGHTS, 500, "SERVER_ERROR", "No numbers");

    window.dispatchEvent(new Event("visibilitychange"));

    expect(await screen.findAllByText("No numbers")).toHaveLength(3);
    expect(screen.getByText("42")).toBeVisible();
  });

  it("does not show an answer without its days", async () => {
    createFakeServer({ insights: { ...countedInsights(), days: undefined as never } });
    renderAdmin({ route: "/activity" });

    expect(await screen.findAllByText("The server sent a response the Admin could not read.")).toHaveLength(3);
  });

  it("says what will appear when there is nothing yet", async () => {
    createFakeServer();
    renderAdmin({ route: "/activity" });

    for (const title of [
      "No conversations yet",
      "The form has not come up in this period",
      "Nothing to show yet",
      "No open questions",
    ]) {
      expect(await screen.findByText(title)).toBeVisible();
    }
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
  });

  it("says nothing of the kind while it loads", async () => {
    const { server } = createFakeServer();
    const held = [holdAnswer(server, "get", INSIGHTS), holdAnswer(server, "get", QUESTIONS)];
    renderAdmin({ route: "/activity" });

    try {
      expect(await screen.findAllByText("Loading...")).toHaveLength(4);
      expect(screen.queryByText(/yet$|^The form has not|^No open/)).not.toBeInTheDocument();
    } finally {
      for (const { release } of held) release();
    }
    expect(await screen.findByText("No open questions")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
  });
});

describe("what visitors ask about most", () => {
  it("lists the FAQs, pages and texts, with a link to each page", async () => {
    createFakeServer({ insights: countedInsights() });
    renderAdmin({ route: "/activity" });

    const panel = within(await findPanel("What visitors ask about most"));
    expect(await panel.findByRole("row", { name: "Parking Page 9" })).toBeVisible();
    expect(panel.getByRole("row", { name: "Do you take walk-ins? FAQ 4" })).toBeVisible();
    expect(panel.getByRole("row", { name: "Price list Text 1" })).toBeVisible();
    expect(panel.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://shop.example/parking",
    ]);
    expect(panel.getByText("Counted since Dec 24.")).toBeVisible();
  });
});

describe("questions without an answer", () => {
  it("shows the words of a visitor as text, and says what is hidden", async () => {
    const question = '<img src=x onerror="alert(1)"> is https://evil.example open?';
    createFakeServer({ unansweredQuestions: [makeUnansweredQuestion({ question, count: 1200 })] });
    renderAdmin({ route: "/activity" });

    const panel = within(await findPanel("Questions without an answer"));
    const words = await panel.findByRole("rowheader", { name: question });
    expect(words).toBeVisible();
    // So that a question in Arabic or Hebrew has its question mark on the left.
    expect(words).toHaveAttribute("dir", "auto");
    expect(panel.getByRole("cell", { name: "1,200" })).toBeVisible();
    expect(panel.getByRole("cell", { name: "Dec 25" })).toBeVisible();
    expect(panel.queryByRole("img")).not.toBeInTheDocument();
    expect(panel.getAllByRole("link").map((link) => link.textContent)).toEqual(["Add an answer"]);
    expect(panel.getByText(/It hides email addresses, long numbers and most links,/)).toBeVisible();
  });

  it("says which questions the assistant turned away, and what to do about it", async () => {
    createFakeServer({
      unansweredQuestions: [
        makeUnansweredQuestion({ question: "Do you offer scuba diving lessons?", isTurnedAway: true }),
        makeUnansweredQuestion({ id: "question_2", question: "Do you sell gift cards?" }),
      ],
    });
    renderAdmin({ route: "/activity" });

    const LABEL = "The assistant turned this away as not about your business.";
    const diving = (await screen.findByText("Do you offer scuba diving lessons?")).closest("tr")!;
    expect(within(diving).getByText(LABEL)).toBeVisible();
    expect(screen.getAllByText(LABEL)).toHaveLength(1);
    expect(
      screen.getByText(
        /If a question here is about your business, add an answer: the assistant then answers questions with the same words instead of turning them away\./,
      ),
    ).toBeVisible();
    // The FAQ gets the question only.
    expect(screen.getByRole("link", { name: "Add an answer to: Do you offer scuba diving lessons?" })).toBeVisible();
  });

  it("leads from a question to a new FAQ", async () => {
    createFakeServer({ unansweredQuestions: [makeUnansweredQuestion()] });
    const { user, address } = renderAdmin({ route: "/activity" });

    await user.click(await screen.findByRole("link", { name: "Add an answer to: Do you ship to Canada?" }));

    const question = await screen.findByRole("textbox", { name: "Question" });
    expect(question).toHaveValue("Do you ship to Canada?");
    expect(question).toHaveFocus();
    expect(address()).toBe("/knowledge");
  });

  it("deletes a question, and puts the focus on the heading of the panel", async () => {
    const { requests } = createFakeServer({
      unansweredQuestions: [
        makeUnansweredQuestion(),
        makeUnansweredQuestion({ id: "question_2", question: "Do you sell gift cards?" }),
      ],
    });
    const { user } = renderAdmin({ route: "/activity" });

    await user.click(await screen.findByRole("button", { name: "Delete the question: Do you ship to Canada?" }));

    expect(await screen.findByText("Question deleted")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Do you ship to Canada?")).not.toBeInTheDocument());
    expect(screen.getByText("Do you sell gift cards?")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Questions without an answer" })).toHaveFocus();
    expect(requests.filter(({ method }) => method === "DELETE").map(({ path }) => path)).toEqual([
      `${QUESTIONS}/question_1`,
    ]);
  });

  it("says at the question why it could not be deleted", async () => {
    const { failNext } = createFakeServer({ unansweredQuestions: [makeUnansweredQuestion()] });
    failNext("DELETE", `${QUESTIONS}/question_1`, 500, "SERVER_ERROR", "The database is read-only");
    const { user } = renderAdmin({ route: "/activity" });
    const button = await screen.findByRole("button", { name: "Delete the question: Do you ship to Canada?" });

    await user.click(button);

    const panel = within(await findPanel("Questions without an answer"));
    expect(await panel.findByText("The database is read-only")).toBeVisible();
    expect(screen.getAllByText("The database is read-only")).toHaveLength(1);
    expect(button).toHaveFocus();
  });

  it("takes a question off the page that was deleted elsewhere", async () => {
    const { state } = createFakeServer({ unansweredQuestions: [makeUnansweredQuestion()] });
    const { user } = renderAdmin({ route: "/activity" });
    const button = await screen.findByRole("button", { name: /^Delete the question/ });
    state.unansweredQuestions = [];

    await user.click(button);

    expect(await screen.findByText("No open questions")).toBeVisible();
    expect(screen.queryByText("Question not found")).not.toBeInTheDocument();
  });

  it("has 10 on a page, and says in the panel when the next page cannot be loaded", async () => {
    const { failNext } = createFakeServer({
      unansweredQuestions: Array.from({ length: 11 }, (_, index) =>
        makeUnansweredQuestion({ id: `question_${index}`, question: `Question number ${index}?` }),
      ),
    });
    const { user } = renderAdmin({ route: "/activity" });
    await screen.findByText("Question number 9?");
    expect(screen.queryByText("Question number 10?")).not.toBeInTheDocument();
    failNext("GET", QUESTIONS, 500, "SERVER_ERROR", "No questions");

    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    expect(await screen.findAllByText("No questions")).toHaveLength(1);
    expect(screen.getByText("Question number 9?")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Question number 10?")).toBeVisible();
    expect(screen.queryByText("No questions")).not.toBeInTheDocument();
  });
});

describe("days", () => {
  it("are written in UTC, with the year if it is not this one", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(formatDay("2026-12-25")).toBe("Dec 25");
    expect(formatDay("2025-12-25")).toBe("Dec 25, 2025");
  });

  it.each([
    ["America/Los_Angeles", "Days are in UTC: a new day begins at 4:00 PM your time."],
    ["Asia/Kolkata", "Days are in UTC: a new day begins at 5:30 AM your time."],
    ["UTC", "Days are in UTC."],
  ])("begin at an hour that the page says: %s", (zone, note) => {
    vi.stubEnv("TZ", zone);
    expect(utcNote(new Date("2026-12-25T12:00:00Z")).replace(/\s/g, " ")).toBe(note);
  });
});
