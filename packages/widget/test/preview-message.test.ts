import { describe, expect, it } from "vitest";
import { readPreviewMessage } from "../src/preview-message.js";

const parent = {};
const page = { origin: "https://janua.example", parent };
const data = { type: "janua-preview", settings: { greeting: "Welcome!" }, view: "lead-form" };

describe("readPreviewMessage", () => {
  it("reads the settings and the view that the Admin sends", () => {
    const message = readPreviewMessage({ origin: page.origin, source: parent, data }, page);
    expect(message).toMatchObject({ settings: { greeting: "Welcome!", color: "#232B3B" }, view: "lead-form" });
  });

  it("ignores a message from another origin", () => {
    for (const origin of ["https://evil.example", "http://janua.example", "https://janua.example:8443", "null", ""]) {
      expect(readPreviewMessage({ origin, source: parent, data }, page)).toBeUndefined();
    }
  });

  it("ignores a message from another window of its own origin", () => {
    for (const source of [{}, null]) {
      expect(readPreviewMessage({ origin: page.origin, source, data }, page)).toBeUndefined();
    }
  });

  it("ignores a message of another kind", () => {
    for (const other of [undefined, null, "janua-preview", {}, { type: "janua-preview-ready" }]) {
      expect(readPreviewMessage({ origin: page.origin, source: parent, data: other }, page)).toBeUndefined();
    }
  });

  it("shows the chat with the defaults when the settings and the view cannot be used", () => {
    const bad = { type: "janua-preview", settings: "x", view: "admin" };
    const message = readPreviewMessage({ origin: page.origin, source: parent, data: bad }, page);
    expect(message).toMatchObject({ settings: { greeting: "Hi! How can I help today?" }, view: "chat" });
  });
});
