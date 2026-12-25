import { isTemporaryFailure } from "../clients/webhook/webhook-client.js";
import { chatBody, webhookKind, type WebhookKind } from "../clients/webhook/webhook-format.js";
import { failureDetails, logFailure } from "../common/error/log-failure.js";
import { leadMessage } from "./lead-message-util.js";
import type { LeadSettingsService } from "./lead-settings-service.js";
import type { LeadCapturedEvent, LeadNotifier, LeadRecord } from "./lead-types.js";

export type SendResult =
  | { isSent: true }
  /** `error` never holds the webhook URL. `isTemporary` when the same attempt may succeed later. */
  | { isSent: false; error: string; isTemporary: boolean };

export type LeadNotificationService = ReturnType<typeof createLeadNotificationService>;

/** Tells the merchant about a lead, in the format that the receiver takes. */
export function createLeadNotificationService({
  notify,
  leadSettingsService,
  publicBaseUrl,
}: {
  notify: LeadNotifier;
  leadSettingsService: LeadSettingsService;
  /** Messages in a chat have no link to the Admin when this is empty. */
  publicBaseUrl: string;
}) {
  return {
    /** Who gets the leads now. With `none`, nothing can be sent. */
    getKind(): WebhookKind {
      return webhookKind(leadSettingsService.getWebhookUrl());
    },

    /** One attempt, at the address that is set when it begins. Never rejects: a failure is logged and returned. */
    async send(lead: LeadRecord, options: { isTest?: boolean } = {}): Promise<SendResult> {
      try {
        const webhookUrl = leadSettingsService.getWebhookUrl();
        const kind = webhookKind(webhookUrl);
        if (kind === "none") throw new Error("No lead webhook is configured");
        const payload =
          kind === "webhook"
            ? leadCapturedEvent(lead, options)
            : chatBody(kind, leadMessage(lead, { kind, publicBaseUrl }));
        await notify(webhookUrl, payload);
        return { isSent: true };
      } catch (error) {
        // Not error.message: it can hold the webhook URL, which may contain a secret.
        const { errorType, status, code } = failureDetails(error);
        const message = `Webhook delivery failed: ${status ? `HTTP ${status}` : (code ?? errorType)}`;
        logFailure("lead.webhook_failed", error, { leadId: lead.id, error: message });
        return { isSent: false, error: message, isTemporary: isTemporaryFailure(error) };
      }
    },
  };
}

function leadCapturedEvent(lead: LeadRecord, { isTest }: { isTest?: boolean }): LeadCapturedEvent {
  const { id, conversationId, name, email, phone, company, message, source, status, createdAt } = lead;
  return {
    event: "lead.captured",
    ...(isTest && { test: true }),
    occurredAt: new Date().toISOString(),
    lead: { id, conversationId, name, email, phone, company, message, source, status, createdAt },
  };
}
