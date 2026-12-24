import type { LeadFormFieldKey, WidgetConfig } from "./widget-settings.js";

export type LeadFormField = { key: LeadFormFieldKey; required: boolean; label: string; placeholder: string };

export type LeadFormValues = Partial<Record<LeadFormFieldKey, string>>;

/** What the server made of a lead. The visitor can correct a refused one, and try a failed one again. */
export type LeadAnswer = { type: "saved" } | { type: "refused" | "failed"; message: string };

const FIELD_ORDER: LeadFormFieldKey[] = ["name", "phone", "email", "company"];
const GENERAL_MESSAGE = "We could not send your details. Please try again.";

/** The fields the merchant asks for, in the order of the form. */
export function leadFormFields(form: WidgetConfig["leadForm"]): LeadFormField[] {
  return FIELD_ORDER.filter((key) => form[key].enabled).map((key) => {
    const { required, label, placeholder } = form[key];
    return { key, required, label, placeholder };
  });
}

/** The first required field without a value. As on the server, spaces are no value; the browser lets them pass. */
export function missingLeadField(fields: LeadFormField[], values: LeadFormValues): LeadFormField | undefined {
  return fields.find(({ key, required }) => required && !values[key]?.trim());
}

/** Reads the answer to `POST /api/lead`. The status is undefined when there was no answer. */
export function readLeadAnswer(status: number | undefined, body: unknown): LeadAnswer {
  if (status !== undefined && status >= 200 && status < 300) return { type: "saved" };
  if (status !== 400) return { type: "failed", message: GENERAL_MESSAGE };
  const { error } = (body ?? {}) as { error?: { message?: unknown } | null };
  const message = error?.message;
  return { type: "refused", message: typeof message === "string" && message.trim() ? message : GENERAL_MESSAGE };
}

/**
 * The form to draw in place of the drawn one, with what was typed in the fields that still exist.
 * Undefined when the visitor would see the same form.
 */
export function changedLeadForm(
  drawn: LeadFormField[],
  current: LeadFormField[],
  typed: LeadFormValues,
): { fields: LeadFormField[]; values: LeadFormValues } | undefined {
  if (JSON.stringify(drawn) === JSON.stringify(current)) return undefined;
  const values = Object.fromEntries(
    current.filter(({ key }) => typed[key] !== undefined).map(({ key }) => [key, typed[key]]),
  );
  return { fields: current, values };
}
