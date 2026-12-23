import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { deleteQaPair, listLeads, updateLeadStatus } from "../src/lib/api.js";
import { createFakeServer, makeLead, makeQaPair } from "./fake-server.js";

const unreadable = { name: "ApiError", status: 0, message: "The server sent a response the Admin could not read." };

describe("the API client", () => {
  it.each([
    ["without a length", undefined],
    ["with a length of 0", { "Content-Length": "0" }],
  ])("refuses a successful answer that has no body, %s", async (_name, headers) => {
    const { server } = createFakeServer();
    server.use(
      http.get("/api/admin/leads", () => new HttpResponse(null, { status: 200, headers })),
      http.patch("/api/admin/leads/lead_1/status", () => new HttpResponse(null, { status: 200, headers })),
    );

    await expect(listLeads()).rejects.toMatchObject(unreadable);
    await expect(updateLeadStatus({ path: { id: "lead_1" }, body: { status: "contacted" } })).rejects.toMatchObject(
      unreadable,
    );
  });

  it.each([
    ["null", null],
    ["a text", "Welcome"],
    ["a list", []],
  ])("refuses a successful answer that is %s instead of an object", async (_name, body) => {
    const { server } = createFakeServer();
    server.use(http.get("/api/admin/leads", () => HttpResponse.json(body)));

    await expect(listLeads()).rejects.toMatchObject(unreadable);
  });

  it("accepts 204, which never has a body", async () => {
    const { state } = createFakeServer({ knowledge: [makeQaPair({ id: "qa_1" })] });

    await deleteQaPair({ path: { id: "qa_1" } });

    expect(state.knowledge).toEqual([]);
  });

  it("returns the body of a successful answer", async () => {
    createFakeServer({ leads: [makeLead({ name: "Ada Park" })] });

    expect((await listLeads()).items.map((lead) => lead.name)).toEqual(["Ada Park"]);
  });
});
