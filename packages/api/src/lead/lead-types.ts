import { z } from "zod";

export interface LeadFormInput {
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  message: string;
  conversationId: string;
}

export const LEAD_STATUSES = ["new", "contacted", "not_interested"] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const NOTIFICATION_STATUSES = ["not_configured", "sent", "failed"] as const;

export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const leadSchema = z
  .object({
    id: z.string(),
    conversationId: z
      .string()
      .nullable()
      .meta({ description: "Null once the conversation has expired and been deleted." }),
    name: z.string(),
    email: z.string().optional(),
    phone: z.string().optional(),
    company: z.string().optional(),
    message: z.string(),
    source: z.literal("janua-widget"),
    status: z.enum(LEAD_STATUSES),
    notificationStatus: z.enum(NOTIFICATION_STATUSES).meta({ description: "Delivery to the lead webhook." }),
    lastNotifyError: z.string().optional(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Lead" });

export type LeadRecord = z.infer<typeof leadSchema>;

export interface LeadCaptureResult {
  id: string;
  isUpdate: boolean;
  notificationStatus: NotificationStatus;
}

/** Tells the business about a new lead. A rejection is recorded on the lead. */
export type LeadNotifier = (url: string, lead: LeadRecord) => Promise<void>;

/** The body posted to the lead webhook. */
export interface LeadCapturedEvent {
  event: "lead.captured";
  occurredAt: string;
  lead: LeadRecord;
}

export type LeadFormFieldKey = "name" | "email" | "phone" | "company";

const leadFormFieldConfigSchema = z
  .object({
    enabled: z.boolean(),
    required: z.boolean(),
    label: z.string(),
    placeholder: z.string(),
  })
  .meta({ id: "LeadFormFieldConfig" });

export type LeadFormFieldConfig = z.infer<typeof leadFormFieldConfigSchema>;

export const leadFormConfigSchema = z.object({
  name: leadFormFieldConfigSchema,
  email: leadFormFieldConfigSchema,
  phone: leadFormFieldConfigSchema,
  company: leadFormFieldConfigSchema,
} satisfies Record<LeadFormFieldKey, typeof leadFormFieldConfigSchema>);

export type LeadFormConfig = z.infer<typeof leadFormConfigSchema>;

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
