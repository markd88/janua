import type { AssistantSettings, BusinessInfo, Lead, QaPair, SetupStatus, WidgetSettings } from "../src/lib/api.js";

/**
 * The rules for request bodies, for the filter of the leads and for periods, copied by hand from the schemas in the `*-api.ts` files of `packages/api/src`.
 * Like the API, each function returns the input trimmed and without unknown fields, or throws `InvalidInput`
 * with a message that names every invalid field.
 */
export class InvalidInput extends Error {}

type Fields = Record<string, unknown>;

// The pattern zod uses for `.email()`.
const EMAIL = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

const LEAD_STATUSES = ["new", "contacted", "not_interested"] as const;
const LEAD_SORTS = ["created_at", "name", "status"] as const;
const SORT_ORDERS = ["asc", "desc"] as const;
const PERIODS = ["7", "30", "90"] as const;
const PROMPT_PLACEHOLDERS = ["business_name", "business_info_json", "knowledge_context", "user_message"];
const WIDGET_POSITIONS = ["bottom-right", "bottom-left"] as const;
const WIDGET_THEMES = ["auto", "light", "dark"] as const;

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
  return parse(body, (fields, issues) => ({ status: option(fields.status, "status", LEAD_STATUSES, issues) }));
}

/** Empty when the address is to be removed. The API also refuses private addresses and a username or password. */
export function parseWebhookUrl(body: unknown): string {
  return parse(body, ({ webhookUrl }, issues) => {
    if (webhookUrl === null) return "";
    const url = text(webhookUrl, "webhookUrl", { max: 2_000 }, issues);
    if (url && !(URL.canParse(url) && /^https?:$/.test(new URL(url).protocol))) {
      issues.push("webhookUrl: Enter an address that starts with http:// or https://");
    }
    return url;
  });
}

export function parseSetupStatus(body: unknown): Pick<SetupStatus, "isDismissed"> {
  return parse(body, (fields, issues) => ({ isDismissed: boolean(fields.isDismissed, "isDismissed", issues) }));
}

/** The query of the list of leads, without its page. */
export function parseLeadQuery(query: Record<string, string>) {
  return parse(query, ({ status, q, sort = "created_at", order = "desc" }, issues) => {
    const search = q === undefined ? undefined : text(q, "q", { min: 1, max: 100 }, issues);
    if (search && /\p{Cc}/u.test(search)) issues.push("q: must not contain control characters");
    return {
      status: status === undefined ? undefined : option(status, "status", LEAD_STATUSES, issues),
      q: search,
      sort: option(sort, "sort", LEAD_SORTS, issues),
      order: option(order, "order", SORT_ORDERS, issues),
    };
  });
}

/** The query of what is counted per day. */
export function parsePeriod(query: Record<string, string>): { days: number } {
  return parse(query, ({ days = "30" }, issues) => ({ days: Number(option(days, "days", PERIODS, issues)) }));
}

export function parseWidgetSettings(body: unknown): WidgetSettings {
  return parse(body, (fields, issues) => {
    const color = text(fields.color, "color", { max: Infinity, isTrimmed: false }, issues);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) issues.push("color: Must be a colour such as #232B3B");
    return {
      color,
      position: option(fields.position, "position", WIDGET_POSITIONS, issues),
      darkMode: option(fields.darkMode, "darkMode", WIDGET_THEMES, issues),
      greeting: text(fields.greeting, "greeting", { min: 1, max: 300 }, issues),
      suggestedQuestions: uniqueTexts(
        fields.suggestedQuestions,
        "suggestedQuestions",
        { max: 4, repeated: "Questions" },
        issues,
      ),
      leadForm: leadForm(fields.leadForm, issues),
      showBranding: boolean(fields.showBranding, "showBranding", issues),
      showSources: boolean(fields.showSources, "showSources", issues),
    };
  });
}

export function parseAssistantSettings(body: unknown): AssistantSettings {
  return parse(body, (fields, issues) => {
    const prompts = (fields.prompts ?? {}) as Fields;
    return {
      prompts: {
        system: prompt(prompts.system, "system", issues),
        knowledgeInjection: prompt(prompts.knowledgeInjection, "knowledgeInjection", issues),
        antiHallucination: prompt(prompts.antiHallucination, "antiHallucination", issues),
        leadCapture: prompt(prompts.leadCapture, "leadCapture", issues),
        handoff: prompt(prompts.handoff, "handoff", issues),
      },
      triggerWords: uniqueTexts(fields.triggerWords, "triggerWords", { max: 50, repeated: "Words" }, issues),
      dailyAnswerLimit: dailyAnswerLimit(fields.dailyAnswerLimit, issues),
    };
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

function option<T extends string>(value: unknown, path: string, options: readonly [T, ...T[]], issues: string[]): T {
  const found = options.find((item) => item === value);
  if (!found) {
    issues.push(`${path}: Invalid option: expected one of ${options.map((item) => `"${item}"`).join("|")}`);
  }
  return found ?? options[0];
}

function boolean(value: unknown, path: string, issues: string[]): boolean {
  if (typeof value !== "boolean") {
    issues.push(`${path}: Invalid input: expected boolean, received ${typeName(value)}`);
  }
  return value === true;
}

/** A list of texts of 1 to 80 characters, each only once ignoring case. `repeated` is what the message calls them. */
function uniqueTexts(
  value: unknown,
  path: string,
  { max, repeated }: { max: number; repeated: string },
  issues: string[],
): string[] {
  if (!Array.isArray(value)) {
    issues.push(`${path}: Invalid input: expected array, received ${typeName(value)}`);
    return [];
  }
  if (value.length > max) issues.push(`${path}: Too big: expected array to have <=${max} items`);
  const texts = value.map((item, index) => text(item, `${path}.${index}`, { min: 1, max: 80 }, issues));
  if (new Set(texts.map((item) => item.toLowerCase())).size < texts.length) {
    issues.push(`${path}: ${repeated} must not repeat`);
  }
  return texts;
}

function prompt(value: unknown, name: keyof AssistantSettings["prompts"], issues: string[]): string {
  const path = `prompts.${name}`;
  const issuesBefore = issues.length;
  const result = text(value, path, { min: 1, max: 4_000 }, issues);
  if (issues.length > issuesBefore) return result;
  const placeholder = /\{\{([^{}]*)\}\}/g;
  const used = [...new Set([...result.matchAll(placeholder)].map(([, found]) => found.trim()))];
  if (name === "knowledgeInjection" && !used.includes("knowledge_context")) {
    issues.push(`${path}: Keep {{knowledge_context}} in this prompt`);
  }
  // The API names at most five of them.
  for (const unknown of used.filter((found) => !PROMPT_PLACEHOLDERS.includes(found))) {
    issues.push(`${path}: Unknown placeholder {{${unknown}}}`);
  }
  const rest = result.replace(placeholder, ".");
  if (rest.includes("{{")) issues.push(`${path}: A {{ does not open a placeholder`);
  const unopened = new RegExp(`\\b(${PROMPT_PLACEHOLDERS.join("|")})\\s*\\}\\}`).exec(rest)?.[1];
  if (unopened) issues.push(`${path}: The }} after ${unopened} closes no placeholder`);
  return result;
}

function dailyAnswerLimit(value: unknown, issues: string[]): number | null {
  if (value === null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1_000_000) return value;
  issues.push("dailyAnswerLimit: Invalid input: expected int from 1 to 1000000");
  return null;
}

function leadForm(value: unknown, issues: string[]): WidgetSettings["leadForm"] {
  const fields = (value ?? {}) as Fields;
  const rule = (key: "email" | "phone" | "company") => {
    const { enabled, required } = (fields[key] ?? {}) as Fields;
    const result = {
      enabled: boolean(enabled, `leadForm.${key}.enabled`, issues),
      required: boolean(required, `leadForm.${key}.required`, issues),
    };
    if (result.required && !result.enabled) {
      issues.push(`leadForm.${key}.required: A field that is not enabled cannot be required`);
    }
    return result;
  };
  const form = { email: rule("email"), phone: rule("phone"), company: rule("company") };
  if (!form.email.enabled && !form.phone.enabled) {
    issues.push("leadForm: At least one of email and phone must be enabled");
  }
  return form;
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
