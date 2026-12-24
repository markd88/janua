import { describe, expect, it } from "vitest";
import { readWidgetSettings } from "../src/widget-settings.js";

/** What the server answers before the merchant has saved anything. */
const DEFAULTS = {
  color: "#232B3B",
  position: "bottom-right",
  darkMode: "auto",
  greeting: "Hi! How can I help today?",
  suggestedQuestions: [],
  leadForm: {
    name: { enabled: true, required: true, label: "Name", placeholder: "Your name" },
    email: { enabled: true, required: false, label: "Email", placeholder: "you@example.com" },
    phone: { enabled: true, required: false, label: "Phone", placeholder: "Phone number" },
    company: { enabled: false, required: false, label: "Company", placeholder: "Company name" },
  },
  showBranding: true,
  showSources: true,
  siteName: "Chat with us",
};

describe("readWidgetSettings", () => {
  it("keeps a full config from the server", () => {
    const config = {
      color: "#ffd400",
      position: "bottom-left",
      darkMode: "dark",
      greeting: "Welcome!",
      suggestedQuestions: ["What are your prices?", "Are you open on Sunday?"],
      leadForm: {
        name: { enabled: true, required: true, label: "Your name", placeholder: "Ada" },
        email: { enabled: true, required: true, label: "Mail", placeholder: "ada@example.com" },
        phone: { enabled: false, required: false, label: "Mobile", placeholder: "555" },
        company: { enabled: true, required: false, label: "Firm", placeholder: "Ada Ltd" },
      },
      showBranding: false,
      showSources: false,
      siteName: "Ada Repairs",
    };
    expect(readWidgetSettings(config)).toEqual(config);
  });

  it("fills in the lead form's texts for the settings of the Admin", () => {
    const { leadForm } = readWidgetSettings({
      leadForm: {
        email: { enabled: false, required: false },
        phone: { enabled: true, required: true },
        company: { enabled: true, required: false },
      },
    });
    expect(leadForm).toEqual({
      name: DEFAULTS.leadForm.name,
      email: { ...DEFAULTS.leadForm.email, enabled: false },
      phone: { ...DEFAULTS.leadForm.phone, required: true },
      company: { ...DEFAULTS.leadForm.company, enabled: true },
    });
  });

  it.each([undefined, null, "settings", 3, [], {}])("gives the defaults for %j", (value) => {
    expect(readWidgetSettings(value)).toEqual(DEFAULTS);
  });

  it("gives the default for each field of a wrong type, and leaves out unknown ones", () => {
    const value = {
      color: 5,
      position: "top",
      darkMode: null,
      greeting: { text: "Hi" },
      suggestedQuestions: "What?",
      leadForm: { name: { enabled: false, required: false }, email: null, phone: { enabled: "yes" }, company: [] },
      showBranding: "no",
      showSources: 0,
      siteName: ["Ada"],
      extra: true,
    };
    expect(readWidgetSettings(value)).toEqual(DEFAULTS);
  });

  it.each(["red; background: url(x)", "red", "#FFF", "#12345G", "#123456;", "#123456\n", ""])(
    "does not take %j for a colour",
    (color) => {
      expect(readWidgetSettings({ color }).color).toBe("#232B3B");
    },
  );

  it("trims the greeting, cuts it to 300 characters and replaces a blank one", () => {
    expect(readWidgetSettings({ greeting: "  Hello  " }).greeting).toBe("Hello");
    expect(readWidgetSettings({ greeting: "a".repeat(10_000) }).greeting).toBe("a".repeat(300));
    expect(readWidgetSettings({ greeting: "😀".repeat(301) }).greeting).toBe("😀".repeat(300));
    expect(readWidgetSettings({ greeting: "  " }).greeting).toBe(DEFAULTS.greeting);
  });

  it("keeps the first four usable questions", () => {
    const nine = Array.from({ length: 9 }, (_, index) => `Question ${index + 1}`);
    expect(readWidgetSettings({ suggestedQuestions: nine }).suggestedQuestions).toEqual(nine.slice(0, 4));

    const mixed = [{ text: "x" }, null, " ", " A ", "A", "<img src=x onerror=alert(1)>", "b".repeat(90)];
    expect(readWidgetSettings({ suggestedQuestions: mixed }).suggestedQuestions).toEqual([
      "A",
      // Kept as it is: the widget only ever sets it as text.
      "<img src=x onerror=alert(1)>",
      "b".repeat(80),
    ]);
  });

  it("takes questions that differ only in case for the same, as the server does", () => {
    const suggestedQuestions = ["Prices?", "prices?", "PRICES?", "Hours?"];
    expect(readWidgetSettings({ suggestedQuestions }).suggestedQuestions).toEqual(["Prices?", "Hours?"]);
  });

  it("does not require a field that is switched off", () => {
    const { leadForm } = readWidgetSettings({ leadForm: { email: { enabled: false, required: true } } });
    expect(leadForm.email).toMatchObject({ enabled: false, required: false });
  });

  it("uses the default lead form when it would ask for neither email nor phone", () => {
    const off = { enabled: false, required: false };
    const { leadForm } = readWidgetSettings({ leadForm: { email: off, phone: off } });
    expect(leadForm).toEqual(DEFAULTS.leadForm);
  });
});
