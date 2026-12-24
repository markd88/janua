import type { BusinessInfo, Lead, QaPair } from "../src/lib/api.js";

/**
 * The rules for request bodies, copied by hand from the schemas in the `*-api.ts` files of `packages/api/src`.
 * Like the API, each function returns the input trimmed and without unknown fields, or throws `InvalidInput`
 * with a message that names every invalid field.
 */
export class InvalidInput extends Error {}

type Fields = Record<string, unknown>;

// The pattern zod uses for `.email()`.
const EMAIL = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

const LEAD_STATUSES = ["new", "contacted", "not_interested"] as const;

export function parseLogin(body: unknown): { password: string } {
  return parse(body, (fields, issues) => ({
    // The one text the API does not trim.
    password: text(fields.password, "password", { min: 1, max: 1_000, isTrimmed: false }, issues),
  }));
}

export function parseBusinessInfo(body: unknown): BusinessInfo {
  return parse(body, (fields, issues) => ({
    businessName: text(fields.businessName, "businessName", { min: 1, max: 160 }, issues),
    phone: text(fields.phone, "phone", { max: 256 }, issues),
    email: email(fields.email, issues),
    address: text(fields.address, "address", { max: 500 }, issues),
    storeHours: text(fields.storeHours, "storeHours", { max: 500 }, issues),
    services: text(fields.services, "services", { max: 4_000 }, issues),
    customFields: customFields(fields.customFields, issues),
  }));
}

export function parseQaPair(body: unknown): Pick<QaPair, "question" | "answer" | "tags"> {
  return parse(body, (fields, issues) => {
    const question = text(fields.question, "question", { min: 1, max: 1_000 }, issues);
    const answer = text(fields.answer, "answer", { min: 1, max: 8_000 }, issues);
    return { question, answer, tags: tags(fields.tags, issues) };
  });
}

export function parseTextSource(body: unknown): { name: string; text: string } {
  return parse(body, textSourceFields);
}

export function parseContentSource(
  body: unknown,
): { type: "text"; name: string; text: string } | { type: "website"; url: string } {
  return parse(body, (fields, issues) => {
    if (fields.type === "text") return { type: "text", ...textSourceFields(fields, issues) };
    if (fields.type !== "website") issues.push("type: Invalid input");
    return { type: "website", url: webAddress(fields.url, issues) };
  });
}

export function parseLeadStatus(body: unknown): Pick<Lead, "status"> {
  return parse(body, (fields, issues) => {
    const status = LEAD_STATUSES.find((item) => item === fields.status);
    if (!status) {
      const options = LEAD_STATUSES.map((item) => `"${item}"`).join("|");
      issues.push(`status: Invalid option: expected one of ${options}`);
    }
    return { status: status ?? "new" };
  });
}

function parse<T>(body: unknown, read: (fields: Fields, issues: string[]) => T): T {
  const issues: string[] = [];
  const input = read((body ?? {}) as Fields, issues);
  if (issues.length > 0) throw new InvalidInput(issues.join("; "));
  return input;
}

function text(
  value: unknown,
  path: string,
  { min = 0, max, isTrimmed = true }: { min?: number; max: number; isTrimmed?: boolean },
  issues: string[],
): string {
  if (typeof value !== "string") {
    issues.push(`${path}: Invalid input: expected string, received ${typeName(value)}`);
    return "";
  }
  const result = isTrimmed ? value.trim() : value;
  // Characters as the API counts them: an emoji is one, although its `length` is 2.
  const { length } = [...result];
  if (length < min) issues.push(`${path}: Too small: expected string to have >=${min} characters`);
  if (length > max) issues.push(`${path}: Too big: expected string to have <=${max} characters`);
  return result;
}

function textSourceFields(fields: Fields, issues: string[]): { name: string; text: string } {
  return {
    name: text(fields.name, "name", { min: 1, max: 160 }, issues),
    text: text(fields.text, "text", { min: 1, max: 30_000 }, issues),
  };
}

/** An http or https address. The API does not trim it. */
function webAddress(value: unknown, issues: string[]): string {
  if (typeof value !== "string" || !URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
    issues.push("url: Invalid URL");
    return "";
  }
  return text(value, "url", { max: 2_000, isTrimmed: false }, issues);
}

/** Only a missing field gets the default. The API refuses null. */
function customFields(value: unknown, issues: string[]): BusinessInfo["customFields"] {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    issues.push(`customFields: Invalid input: expected record, received ${typeName(value)}`);
    return {};
  }
  if (Object.keys(value).length > 20) issues.push("customFields: At most 20 custom fields are allowed");
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if ([...key.trim()].length > 120) issues.push(`customFields.${key}: Invalid key in record`);
      return [key.trim(), text(item, `customFields.${key}`, { max: 1_000 }, issues)];
    }),
  );
}

/** Only a missing field gets the default. The API refuses null. */
function tags(value: unknown, issues: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push(`tags: Invalid input: expected array, received ${typeName(value)}`);
    return [];
  }
  if (value.length > 20) issues.push("tags: Too big: expected array to have <=20 items");
  return value.map((tag, index) => text(tag, `tags.${index}`, { min: 1, max: 64 }, issues));
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

/** An address or exactly "": the API refuses an email of only spaces. */
function email(value: unknown, issues: string[]): string {
  if (value === "") return "";
  if (typeof value !== "string") {
    issues.push("email: Invalid input");
    return "";
  }
  if (!EMAIL.test(value.trim())) issues.push("email: Invalid email address");
  return text(value, "email", { max: 254 }, issues);
}
