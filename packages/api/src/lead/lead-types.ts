export interface LeadFormInput {
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  message: string;
  conversationId: string;
}

export interface LeadRecord extends LeadFormInput {
  id: string;
  source: "janua-widget";
  status: "new" | "contacted" | "not_interested";
  notificationStatus: "not_configured" | "sent" | "failed";
  lastNotifyError?: string;
  createdAt: string;
}

export interface LeadCaptureResult {
  id: string;
  isUpdate: boolean;
  notificationStatus: LeadRecord["notificationStatus"];
}

export type LeadFormFieldKey = "name" | "email" | "phone" | "company";

export interface LeadFormFieldConfig {
  enabled: boolean;
  required: boolean;
  label: string;
  placeholder: string;
}

export type LeadFormConfig = Record<LeadFormFieldKey, LeadFormFieldConfig>;

export const LEAD_FORM_FIELD_KEYS: LeadFormFieldKey[] = ["name", "phone", "email", "company"];

export const DEFAULT_LEAD_FORM_CONFIG: LeadFormConfig = {
  name: {
    enabled: true,
    required: true,
    label: "Name",
    placeholder: "Your name",
  },
  phone: {
    enabled: true,
    required: false,
    label: "Phone",
    placeholder: "Phone number",
  },
  email: {
    enabled: true,
    required: false,
    label: "Email",
    placeholder: "you@example.com",
  },
  company: {
    enabled: false,
    required: false,
    label: "Company",
    placeholder: "Company name",
  },
};

export function normalizeLeadFormConfig(value: unknown): LeadFormConfig {
  const input = isRecord(value) ? value : {};
  return Object.fromEntries(
    LEAD_FORM_FIELD_KEYS.map((key) => {
      const raw = isRecord(input[key]) ? input[key] : {};
      const fallback = DEFAULT_LEAD_FORM_CONFIG[key];
      const enabled = key === "name" || key === "email" || key === "phone" ? true : false;
      const required = key === "name" ? true : false;
      return [
        key,
        {
          enabled,
          required: required && enabled,
          label: textOrDefault(raw.label, fallback.label, 80),
          placeholder: textOrDefault(raw.placeholder, fallback.placeholder, 120),
        } satisfies LeadFormFieldConfig,
      ];
    }),
  ) as LeadFormConfig;
}

function textOrDefault(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
