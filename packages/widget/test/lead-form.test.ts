import { describe, expect, it } from "vitest";
import { changedLeadForm, leadFormFields, missingLeadField, readLeadAnswer } from "../src/lead-form.js";
import { DEFAULT_WIDGET_CONFIG } from "../src/widget-settings.js";

const { leadForm } = DEFAULT_WIDGET_CONFIG;
const GENERAL_MESSAGE = "We could not send your details. Please try again.";

describe("leadFormFields", () => {
  it("lists the fields that are asked for, in the order of the form", () => {
    expect(leadFormFields(leadForm).map(({ key }) => key)).toEqual(["name", "phone", "email"]);
  });
});

describe("missingLeadField", () => {
  const fields = leadFormFields({ ...leadForm, phone: { ...leadForm.phone, required: true } });

  it("finds the first required field without a value", () => {
    expect(missingLeadField(fields, {})?.key).toBe("name");
    expect(missingLeadField(fields, { name: "Ada", email: "ada@example.com" })?.key).toBe("phone");
  });

  it("counts spaces as no value", () => {
    expect(missingLeadField(fields, { name: "Ada", phone: "  " })?.key).toBe("phone");
  });

  it("finds nothing when only optional fields are empty", () => {
    expect(missingLeadField(fields, { name: "Ada", phone: "555" })).toBeUndefined();
  });
});

describe("readLeadAnswer", () => {
  it("takes any successful status as saved", () => {
    expect(readLeadAnswer(201, undefined)).toEqual({ type: "saved" });
  });

  it("passes on why the server refused the lead", () => {
    const body = { error: { code: "REQUEST_INVALID", message: "Phone is required" } };
    expect(readLeadAnswer(400, body)).toEqual({ type: "refused", message: "Phone is required" });
  });

  it.each([undefined, null, "Bad request", {}, { error: null }, { error: { message: 5 } }, { error: { message: " " } }])(
    "has a message of its own for a refusal without a reason: %j",
    (body) => {
      expect(readLeadAnswer(400, body)).toEqual({ type: "refused", message: GENERAL_MESSAGE });
    },
  );

  it.each([undefined, 401, 429, 500, 503])("keeps the reason of any other failure to itself: %s", (status) => {
    const body = { error: { code: "SERVER_ERROR", message: "Internal server error" } };
    expect(readLeadAnswer(status, body)).toEqual({ type: "failed", message: GENERAL_MESSAGE });
  });
});

describe("changedLeadForm", () => {
  const drawn = leadFormFields(leadForm);
  const typed = { name: "Ada", phone: "555", email: "ada@example.com" };

  it("is undefined when the visitor would see the same form", () => {
    const current = leadFormFields({ ...leadForm, company: { ...leadForm.company, label: "Firm" } });
    expect(changedLeadForm(drawn, current, typed)).toBeUndefined();
  });

  it("keeps what was typed in the fields that still exist", () => {
    const current = leadFormFields({
      ...leadForm,
      phone: { ...leadForm.phone, enabled: false },
      company: { ...leadForm.company, enabled: true, required: true },
    });
    expect(changedLeadForm(drawn, current, typed)).toEqual({
      fields: current,
      values: { name: "Ada", email: "ada@example.com" },
    });
  });

  it("notices a field that has become required", () => {
    const current = leadFormFields({ ...leadForm, phone: { ...leadForm.phone, required: true } });
    expect(changedLeadForm(drawn, current, typed)).toEqual({ fields: current, values: typed });
  });
});
