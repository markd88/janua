import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { createFakeServer, makeLead, makeSetupStatus } from "./fake-server.js";
import { holdAnswer } from "./hold-answer.js";
import { renderAdmin } from "./render-admin.js";

const PATH = "/api/admin/setup-status";
const nothingDone = makeSetupStatus({
  usesDefaultCredentials: true,
  hasOwnBusinessInfo: false,
  hasOwnKnowledge: false,
  hasLead: false,
  widgetOrigin: null,
  allowedOrigins: ["http://localhost:3000"],
  hasNotifications: false,
});

const findPanel = async () => within(await screen.findByRole("region", { name: "First steps" }));
const step = (panel: Awaited<ReturnType<typeof findPanel>>, name: string) => panel.getByRole("listitem", { name });
/** Comes back from another tab of the browser. */
const comeBack = () => void window.dispatchEvent(new Event("visibilitychange"));
/** The page is there, and the Admin has used an answer about the first steps. */
async function expectNoPanel(requests: Array<{ path: string }>) {
  await screen.findByRole("button", { name: "Refresh Leads" });
  await waitFor(() => {
    // It does not ask again before it has the first answer.
    comeBack();
    expect(requests.filter(({ path }) => path === PATH).length).toBeGreaterThan(1);
  });
  expect(screen.queryByRole("region", { name: "First steps" })).not.toBeInTheDocument();
}

describe("the first steps", () => {
  it("stand above the inbox of a new installation, with what to do for each", async () => {
    createFakeServer({ setupStatus: nothingDone });
    renderAdmin({ route: "/" });
    const panel = await findPanel();

    expect(panel.getByText("0 of 5 done")).toBeVisible();
    expect(panel.getAllByRole("listitem")).toHaveLength(6);
    expect(step(panel, "Set your own password")).toHaveTextContent("JANUA_ADMIN_PASSWORD");
    const basics = within(step(panel, "Fill in your business basics"));
    expect(basics.getByRole("link")).toHaveAttribute("href", "/knowledge");
    expect(within(step(panel, "Send yourself a test lead")).getByRole("link")).toHaveAttribute("href", "/demo");
    expect(step(panel, "Put the widget on your website")).toHaveTextContent("http://localhost:3000");
    expect(step(panel, "Get told about new leads")).toHaveTextContent("Optional");
    expect(screen.getByRole("button", { name: "Refresh Leads" })).toBeVisible();
  });

  it.each([
    ["Set your own password", { usesDefaultCredentials: false }],
    ["Fill in your business basics", { hasOwnBusinessInfo: true }],
    ["Add what the assistant should know", { hasOwnKnowledge: true }],
    ["Send yourself a test lead", { hasLead: true }],
    ["Put the widget on your website", { widgetOrigin: "https://shop.example" }],
  ])("tick only %s when only that is done", async (name, change) => {
    createFakeServer({ setupStatus: { ...nothingDone, ...change } });
    renderAdmin();
    const panel = await findPanel();

    expect(panel.getByText("1 of 5 done")).toBeVisible();
    expect(step(panel, name)).toHaveTextContent("Done");
    const done = panel.getAllByRole("listitem").filter((item) => within(item).queryByText("Done"));
    expect(done).toHaveLength(1);
  });

  it("say where the widget was seen, which may be a test page", async () => {
    createFakeServer({ setupStatus: { ...nothingDone, widgetOrigin: "http://localhost:8080" } });
    renderAdmin();

    const done = step(await findPanel(), "Put the widget on your website");
    expect(done).toHaveTextContent("Seen on http://localhost:8080");
    // A script can send any allowed address, so it is text and leads nowhere.
    expect(within(done).queryByRole("link")).not.toBeInTheDocument();
  });

  it("name the default API key too, which also keeps the password step open", async () => {
    createFakeServer({ setupStatus: nothingDone });
    renderAdmin();

    expect(step(await findPanel(), "Set your own password")).toHaveTextContent(
      "If JANUA_ADMIN_API_KEY is admin-key, replace or remove it too.",
    );
  });

  it("say that a step is optional also when it is done", async () => {
    createFakeServer({ setupStatus: { ...nothingDone, hasNotifications: true } });
    renderAdmin();
    const panel = await findPanel();

    // Otherwise its tick would contradict the count.
    expect(panel.getByText("0 of 5 done")).toBeVisible();
    expect(within(step(panel, "Get told about new leads")).getByText("Done")).toBeVisible();
    expect(within(step(panel, "Get told about new leads")).getByText("Optional")).toBeVisible();
  });

  it.each([
    ["Send yourself a test lead", { hasLead: true }],
    ["Fill in your business basics", { hasOwnBusinessInfo: true }],
  ])("keep the focus on %s when it is done", async (name, change) => {
    const { state } = createFakeServer({ setupStatus: nothingDone });
    renderAdmin();
    const panel = await findPanel();
    within(step(panel, name)).getByRole("link").focus();
    state.setupStatus = { ...nothingDone, ...change };

    comeBack();

    expect(await screen.findByText("1 of 5 done")).toBeVisible();
    expect(within(step(panel, name)).getByText(name)).toHaveFocus();
  });

  it("leave the focus where it is when another step is done", async () => {
    const { state } = createFakeServer({ setupStatus: nothingDone });
    renderAdmin();
    const panel = await findPanel();
    const link = within(step(panel, "Fill in your business basics")).getByRole("link");
    link.focus();
    state.setupStatus = { ...nothingDone, hasLead: true };

    comeBack();

    expect(await screen.findByText("1 of 5 done")).toBeVisible();
    expect(link).toHaveFocus();
  });

  it("is gone once the required steps are done", async () => {
    const { requests } = createFakeServer({ setupStatus: makeSetupStatus({ hasNotifications: false }) });
    renderAdmin();

    await expectNoPanel(requests);
  });

  it("stays hidden after a reload", async () => {
    const { requests } = createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin();
    await user.click((await findPanel()).getByRole("button", { name: "Hide these steps" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "First steps" })).not.toBeInTheDocument());
    expect(requests).toContainEqual(
      expect.objectContaining({ method: "PUT", path: PATH, body: { isDismissed: true } }),
    );

    cleanup();
    requests.length = 0;
    renderAdmin();
    await expectNoPanel(requests);
  });

  it("stay when hiding them fails, and say why", async () => {
    const { failNext } = createFakeServer({ setupStatus: nothingDone });
    failNext("PUT", PATH, 500, "SERVER_ERROR", "The database is unavailable");
    const { user } = renderAdmin();
    await user.click((await findPanel()).getByRole("button", { name: "Hide these steps" }));

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect((await findPanel()).getByRole("button", { name: "Hide these steps" })).toBeEnabled();
  });

  it("look again when the merchant comes back from another tab", async () => {
    const { state } = createFakeServer({ setupStatus: nothingDone });
    renderAdmin();
    await findPanel();
    state.setupStatus = { ...nothingDone, hasLead: true };

    comeBack();

    expect(await screen.findByText("1 of 5 done")).toBeVisible();
  });

  it("shows nothing when the state cannot be loaded, and leaves the inbox as it is", async () => {
    const { server, requests } = createFakeServer({
      setupStatus: nothingDone,
      leads: [makeLead({ name: "Ada Park" })],
    });
    server.use(
      http.get(PATH, () => {
        requests.push({ method: "GET", path: PATH, query: {}, body: undefined });
        return HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "The database is unavailable" } },
          { status: 500 },
        );
      }),
    );
    renderAdmin();

    await expectNoPanel(requests);
    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect(await screen.findByText("Ada Park")).toBeVisible();
  });

  it("shows nothing when the answer lacks a field", async () => {
    const { server, requests } = createFakeServer();
    server.use(
      http.get(PATH, () => {
        requests.push({ method: "GET", path: PATH, query: {}, body: undefined });
        return HttpResponse.json({ isDismissed: false });
      }),
    );
    renderAdmin();

    await expectNoPanel(requests);
  });

  it("are only on the page of the leads", async () => {
    createFakeServer({ setupStatus: nothingDone });
    renderAdmin({ route: "/backup" });
    await screen.findByRole("link", { name: "Download backup" });

    expect(screen.queryByRole("region", { name: "First steps" })).not.toBeInTheDocument();
  });

  it("do not appear before the server has answered", async () => {
    const { server } = createFakeServer({ setupStatus: nothingDone, leads: [makeLead({ name: "Ada Park" })] });
    const answer = holdAnswer(server, "get", PATH);
    renderAdmin();
    await screen.findByText("Ada Park");
    expect(screen.queryByRole("region", { name: "First steps" })).not.toBeInTheDocument();

    answer.release();

    await findPanel();
  });

  it("stay on the page when looking again fails", async () => {
    const { failNext } = createFakeServer({ setupStatus: nothingDone });
    renderAdmin();
    await findPanel();
    failNext("GET", PATH, 500, "SERVER_ERROR", "The database is unavailable");

    comeBack();

    expect(await screen.findByText("The database is unavailable")).toBeVisible();
    expect((await findPanel()).getByText("0 of 5 done")).toBeVisible();
  });

  it("say only how to get the code when every website is allowed", async () => {
    createFakeServer({ setupStatus: { ...nothingDone, allowedOrigins: ["*"] } });
    renderAdmin();
    const item = step(await findPanel(), "Put the widget on your website");

    expect(item).toHaveTextContent("Copy the code into your website.");
    expect(item).not.toHaveTextContent("JANUA_ALLOWED_ORIGINS");
    expect(within(item).getByRole("link")).toHaveAttribute("href", "/site");
  });

  it("leave the focus on the heading of the page when they are hidden with the keyboard", async () => {
    createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin();
    const hide = (await findPanel()).getByRole("button", { name: "Hide these steps" });
    expect(document.body).toHaveFocus();
    hide.focus();

    await user.keyboard("{Enter}");

    await waitFor(() => expect(hide).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Lead Center" })).toHaveFocus();
  });

  it("do not take the focus from where the merchant has gone meanwhile", async () => {
    const { server } = createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin();
    const hide = (await findPanel()).getByRole("button", { name: "Hide these steps" });
    const answer = holdAnswer(server, "put", PATH);
    await user.click(hide);
    const search = screen.getByRole("textbox", { name: "Search leads" });
    await user.click(search);

    answer.release();

    await waitFor(() => expect(hide).not.toBeInTheDocument());
    expect(search).toHaveFocus();
  });

  it("are hidden once on a double click", async () => {
    const { requests } = createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin();
    const hide = (await findPanel()).getByRole("button", { name: "Hide these steps" });

    await user.dblClick(hide);

    await waitFor(() => expect(hide).not.toBeInTheDocument());
    expect(requests.filter(({ method, path }) => method === "PUT" && path === PATH)).toHaveLength(1);
  });

  it("stay hidden when an answer from before arrives late", async () => {
    const { server, requests } = createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin();
    const hide = (await findPanel()).getByRole("button", { name: "Hide these steps" });
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(
        PATH,
        async () => {
          requests.push({ method: "GET", path: `${PATH} (late)`, query: {}, body: undefined });
          await isReleased;
          return HttpResponse.json(nothingDone);
        },
        { once: true },
      ),
    );
    comeBack();
    await waitFor(() => expect(requests.map(({ path }) => path)).toContain(`${PATH} (late)`));

    await user.click(hide);
    await waitFor(() => expect(hide).not.toBeInTheDocument());
    release();

    await expectNoPanel(requests);
  });

  it("know the business basics that are saved on the way back to the leads", async () => {
    const { server, state } = createFakeServer({ setupStatus: nothingDone });
    const { user } = renderAdmin({ route: "/knowledge" });
    await user.type(await screen.findByRole("textbox", { name: "Business name" }), "Harbor Physio");
    const save = holdAnswer(server, "put", "/api/admin/business-info");
    await user.click(screen.getByRole("link", { name: /Lead Inbox/ }));
    expect((await findPanel()).getByText("0 of 5 done")).toBeVisible();

    state.setupStatus = { ...nothingDone, hasOwnBusinessInfo: true };
    save.release();

    expect(await screen.findByText("1 of 5 done")).toBeVisible();
  });
});
