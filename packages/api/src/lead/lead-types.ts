import { z } from "zod";
import { assertSafeWebhookUrl } from "../clients/webhook/webhook-client.js";
import { WEBHOOK_KINDS } from "../clients/webhook/webhook-format.js";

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

export const leadFilterSchema = z.object({
  status: z.enum(LEAD_STATUSES).optional().meta({ description: "Only the leads with this status." }),
  q: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((text) => !/\p{Cc}/u.test(text), { error: "must not contain control characters" })
    .optional()
    .meta({
      description:
        "Only the leads whose name, email, phone or company holds this text, whatever the case. " +
        "Control characters are refused.",
    }),
});

export type LeadFilter = z.infer<typeof leadFilterSchema>;

export const leadSortSchema = z.object({
  sort: z.enum(["created_at", "name", "status"]).default("created_at"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type LeadSort = z.infer<typeof leadSortSchema>;

export const leadCountsSchema = z
  .object({
    new: z.number().int(),
    contacted: z.number().int(),
    notInterested: z.number().int(),
  })
  .meta({ id: "LeadCounts" });

export type LeadCounts = z.infer<typeof leadCountsSchema>;

export const NOTIFICATION_STATUSES = ["not_configured", "pending", "sent", "failed"] as const;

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
    notificationStatus: z.enum(NOTIFICATION_STATUSES).meta({
      description:
        "Delivery to the lead webhook. `pending` while the lead is being sent or waits to be tried again after a " +
        "failure, which `lastNotifyError` then says.",
    }),
    lastNotifyError: z
      .string()
      .optional()
      .meta({ description: "Why the last attempt failed. Never holds the webhook URL." }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Lead" });

export type LeadRecord = z.infer<typeof leadSchema>;

export const failedDeliverySchema = z
  .object({
    leadId: z.string(),
    name: z.string(),
    error: z.string().meta({ description: "Why the last attempt failed. Never holds the webhook URL." }),
    attempts: z
      .int()
      .min(0)
      .nullable()
      .meta({
        description:
          "How many attempts have ended since the visitor last sent the form, also those by hand. Null if that is not " +
          "known, for a lead from before Janua counted them.",
      }),
    lastAttemptAt: z.iso
      .datetime()
      .nullable()
      .meta({ description: "When the last attempt ended. Null if that is not known." }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "FailedDelivery", description: "A lead whose delivery to the lead webhook has finally failed." });

export type FailedDelivery = z.infer<typeof failedDeliverySchema>;

export interface LeadCaptureResult {
  id: string;
  isUpdate: boolean;
}

export const leadNotificationsSchema = z
  .object({
    kind: z.enum(WEBHOOK_KINDS).meta({ description: "Who gets the leads. `none` when nobody does." }),
    hasWebhook: z.boolean(),
    webhookHint: z
      .string()
      .nullable()
      .meta({
        description:
          "Enough of the webhook URL to recognise it, such as `hooks.slack.com/…a1B2`, without its secret. Null when " +
          "there is none.",
      }),
  })
  .meta({ id: "LeadNotifications" });

export type LeadNotifications = z.infer<typeof leadNotificationsSchema>;

export const MAX_WEBHOOK_URL_LENGTH = 2_000;

export const leadNotificationsInputSchema = z
  .object({
    webhookUrl: z
      .string()
      .trim()
      .max(MAX_WEBHOOK_URL_LENGTH)
      .nullable()
      .meta({ description: "Where new leads are sent. An empty string or null for nowhere." }),
  })
  .meta({ id: "LeadNotificationsInput" });

export type LeadNotificationsInput = z.infer<typeof leadNotificationsInputSchema>;

/**
 * The value in the database. Accepts private addresses whatever the configuration says: if it no longer allows them,
 * sending fails, and the lead shows it.
 */
export const storedLeadNotificationsSchema = z.object({
  webhookUrl: z.string().refine((url) => !url || isWebhookUrl(url), { error: "must be a URL that can be used" }),
});

function isWebhookUrl(url: string): boolean {
  try {
    assertSafeWebhookUrl(url, { allowPrivateNetwork: true });
    return true;
  } catch {
    return false;
  }
}

export const leadDeliverySchema = z
  .object({
    status: z.enum(NOTIFICATION_STATUSES).exclude(["pending"]),
    error: z.string().optional().meta({ description: "Why it failed. Never holds the webhook URL." }),
  })
  .meta({ id: "LeadDelivery" });

export type LeadDelivery = z.infer<typeof leadDeliverySchema>;

/** Posts `payload` as JSON to the lead webhook. A rejection means that it was not delivered. */
export type LeadNotifier = (url: string, payload: unknown) => Promise<void>;

/** The body posted to a lead webhook that is not a chat. */
export interface LeadCapturedEvent {
  event: "lead.captured";
  /** Only in the test that the merchant sends. */
  test?: true;
  occurredAt: string;
  /** Without the state of the notification, which is Janua's own. */
  lead: Omit<LeadRecord, "notificationStatus" | "lastNotifyError">;
}

export type LeadFormFieldKey = "name" | "email" | "phone" | "company";

const fieldRuleSchema = z
  .object({ enabled: z.boolean(), required: z.boolean() })
  .refine((rule) => rule.enabled || !rule.required, {
    message: "A field that is not enabled cannot be required",
    path: ["required"],
  })
  .meta({ id: "FieldRule" });

export type FieldRule = z.infer<typeof fieldRuleSchema>;

/** Which fields the merchant asks for. The name is not one of them: it is always asked and required. */
export const leadFormRulesSchema = z
  .object({ email: fieldRuleSchema, phone: fieldRuleSchema, company: fieldRuleSchema })
  .refine((rules) => rules.email.enabled || rules.phone.enabled, {
    message: "At least one of email and phone must be enabled",
  });

export type LeadFormRules = z.infer<typeof leadFormRulesSchema>;

export const DEFAULT_LEAD_FORM_RULES: LeadFormRules = {
  email: { enabled: true, required: false },
  phone: { enabled: true, required: false },
  company: { enabled: false, required: false },
};

const leadFormFieldConfigSchema = z
  .object({
    enabled: z.boolean(),
    required: z.boolean(),
    label: z.string(),
    placeholder: z.string(),
  })
  .meta({ id: "LeadFormFieldConfig" });

export const leadFormConfigSchema = z.object({
  name: leadFormFieldConfigSchema,
  email: leadFormFieldConfigSchema,
  phone: leadFormFieldConfigSchema,
  company: leadFormFieldConfigSchema,
} satisfies Record<LeadFormFieldKey, typeof leadFormFieldConfigSchema>);

export type LeadFormConfig = z.infer<typeof leadFormConfigSchema>;

/** The form as the widget shows it: the merchant's rules with the labels and placeholders. */
export function buildLeadForm({ email, phone, company }: LeadFormRules): LeadFormConfig {
  return {
    name: { enabled: true, required: true, label: "Name", placeholder: "Your name" },
    email: { ...email, label: "Email", placeholder: "you@example.com" },
    phone: { ...phone, label: "Phone", placeholder: "Phone number" },
    company: { ...company, label: "Company", placeholder: "Company name" },
  };
}
