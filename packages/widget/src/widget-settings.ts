export type WidgetConfig = {
  color: string;
  position: "bottom-right" | "bottom-left";
  darkMode: "auto" | "light" | "dark";
  greeting: string;
  suggestedQuestions: string[];
  leadForm: LeadFormConfig;
  showBranding: boolean;
  showSources: boolean;
  siteName: string;
};

export type LeadFormFieldKey = "name" | "email" | "phone" | "company";

type LeadFormField = { enabled: boolean; required: boolean; label: string; placeholder: string };

type LeadFormConfig = Record<LeadFormFieldKey, LeadFormField>;

const MAX_GREETING_CHARACTERS = 300;
const MAX_QUESTIONS = 4;
const MAX_QUESTION_CHARACTERS = 80;

/** What a site gets that has chosen nothing. A test in `packages/api` holds it to the server's defaults. */
export const DEFAULT_WIDGET_CONFIG: WidgetConfig = {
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

/**
 * Reads the config of the server, or the settings that the Admin sends to a preview, which have no
 * texts for the lead form. Whatever is missing or cannot be used gets its default. It does not throw.
 */
export function readWidgetSettings(value: unknown): WidgetConfig {
  const settings = asRecord(value);
  const defaults = DEFAULT_WIDGET_CONFIG;
  const { color } = settings;
  return {
    color: typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : defaults.color,
    position: oneOf(settings.position, ["bottom-right", "bottom-left"], defaults.position),
    darkMode: oneOf(settings.darkMode, ["auto", "light", "dark"], defaults.darkMode),
    greeting: cut(readText(settings.greeting, defaults.greeting), MAX_GREETING_CHARACTERS),
    suggestedQuestions: readQuestions(settings.suggestedQuestions),
    leadForm: readLeadForm(settings.leadForm),
    showBranding: readBoolean(settings.showBranding, defaults.showBranding),
    showSources: readBoolean(settings.showSources, defaults.showSources),
    siteName: readText(settings.siteName, defaults.siteName),
  };
}

function readQuestions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const questions = value.map((question) => cut(readText(question, ""), MAX_QUESTION_CHARACTERS)).filter(Boolean);
  const isFirst = (question: string, index: number) =>
    questions.findIndex((other) => other.toLowerCase() === question.toLowerCase()) === index;
  return questions.filter(isFirst).slice(0, MAX_QUESTIONS);
}

function readLeadForm(value: unknown): LeadFormConfig {
  const fields = asRecord(value);
  const defaults = DEFAULT_WIDGET_CONFIG.leadForm;
  const readField = (key: LeadFormFieldKey): LeadFormField => {
    const field = asRecord(fields[key]);
    const enabled = readBoolean(field.enabled, defaults[key].enabled);
    return {
      enabled,
      required: enabled && readBoolean(field.required, defaults[key].required),
      label: readText(field.label, defaults[key].label),
      placeholder: readText(field.placeholder, defaults[key].placeholder),
    };
  };
  const form = {
    // The server refuses a lead without a name.
    name: { ...readField("name"), enabled: true, required: true },
    email: readField("email"),
    phone: readField("phone"),
    company: readField("company"),
  };
  // As on the server: a form that gives no way to reach the visitor is replaced as a whole.
  return form.email.enabled || form.phone.enabled ? form : defaults;
}

function readText(value: unknown, fallback: string): string {
  return (typeof value === "string" && value.trim()) || fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, options: T[], fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

/** Cuts between characters, not inside an emoji. */
function cut(text: string, maxCharacters: number): string {
  return text.length <= maxCharacters ? text : [...text].slice(0, maxCharacters).join("");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
