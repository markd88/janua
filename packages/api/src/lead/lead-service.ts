import { deliverWebhook } from "../clients/webhook/webhook-client.js";
import { BadRequestError, NotFoundError } from "../common/error/app-error.js";
import { failureDetails, logFailure } from "../common/error/log-failure.js";
import type { Page, PaginationInput } from "../common/http/pagination.js";
import type { ConversationService } from "../conversation/conversation-service.js";
import type { SiteService } from "../site/site-service.js";
import { toCsv } from "./lead-csv-util.js";
import type { LeadDao } from "./lead-dao.js";
import {
  buildLeadForm,
  type LeadCapturedEvent,
  type LeadCaptureResult,
  type LeadCounts,
  type LeadFilter,
  type LeadFormConfig,
  type LeadFormInput,
  type LeadNotifier,
  type LeadRecord,
  type LeadSort,
  type LeadStatus,
} from "./lead-types.js";

const SUBMITTED_USER_MESSAGE = "I just submitted the form.";
const SUBMITTED_ASSISTANT_MESSAGE = "We received your form and will contact you soon.";

export interface LeadServiceDependencies {
  leadDao: LeadDao;
  siteService: SiteService;
  conversationService: ConversationService;
  notify: LeadNotifier;
  /** Leads are not sent anywhere when this is empty. */
  webhookUrl: string;
}

export type LeadService = ReturnType<typeof createLeadService>;

export function createLeadService({
  leadDao,
  siteService,
  conversationService,
  notify,
  webhookUrl,
}: LeadServiceDependencies) {
  async function capture(input: LeadFormInput): Promise<LeadCaptureResult> {
    const { lead, ...result } = leadDao.upsert({
      id: crypto.randomUUID(),
      conversationId: input.conversationId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      company: input.company,
      message: input.message,
      source: "janua-widget",
      status: "new",
      notificationStatus: "not_configured",
      createdAt: new Date().toISOString(),
    });
    if (!webhookUrl) return { ...result, notificationStatus: "not_configured" };

    try {
      await notify(webhookUrl, lead);
      leadDao.updateNotification(result.id, "sent");
      return { ...result, notificationStatus: "sent" };
    } catch (error) {
      // Not error.message: it can hold the webhook URL, which may contain a secret.
      const { errorType, status, code } = failureDetails(error);
      const message = `Webhook delivery failed: ${status ? `HTTP ${status}` : (code ?? errorType)}`;
      logFailure("lead.webhook_failed", error, { leadId: result.id, error: message });
      leadDao.updateNotification(result.id, "failed", message);
      return { ...result, notificationStatus: "failed" };
    }
  }

  return {
    /** Saves the visitor's form, notifies the webhook and notes the submission in the conversation. */
    async submit(input: LeadFormInput & { siteToken: string; visitorId: string }): Promise<LeadCaptureResult> {
      const { siteToken, conversationId, visitorId } = input;
      siteService.assertSiteToken(siteToken);
      const fields = applyLeadForm(input, buildLeadForm(siteService.getWidgetSettings().leadForm));
      conversationService.ensure({ conversationId, visitorId });

      const result = await capture(fields);
      conversationService.appendMessage({
        conversationId,
        visitorId,
        message: { role: "user", content: SUBMITTED_USER_MESSAGE, createdAt: new Date().toISOString() },
      });
      conversationService.appendMessage({
        conversationId,
        visitorId,
        message: { role: "assistant", content: SUBMITTED_ASSISTANT_MESSAGE, createdAt: new Date().toISOString() },
      });
      return result;
    },

    listPage(query: LeadFilter & LeadSort, pagination: PaginationInput): Page<LeadRecord> {
      return leadDao.listPage(query, pagination);
    },

    countByStatus(): LeadCounts {
      return leadDao.countByStatus();
    },

    /** Every lead that matches the filter, newest first, as a CSV file. */
    exportCsv(filter: LeadFilter): string {
      return toCsv(leadDao.list(filter));
    },

    delete(id: string): void {
      if (!leadDao.delete(id)) throw new NotFoundError("Lead not found");
    },

    updateStatus(id: string, status: LeadStatus): LeadRecord {
      const lead = leadDao.updateStatus(id, status);
      if (!lead) throw new NotFoundError("Lead not found");
      return lead;
    },
  };
}

/** The default `notify`: posts the lead to the webhook. */
export async function deliverLeadWebhook(
  url: string,
  lead: LeadRecord,
  options: { allowPrivateNetwork: boolean },
): Promise<void> {
  const event: LeadCapturedEvent = { event: "lead.captured", occurredAt: new Date().toISOString(), lead };
  await deliverWebhook(url, event, options);
}

/**
 * The input without the fields the merchant does not ask for.
 * Throws BadRequestError when a required field is missing or blank.
 */
function applyLeadForm(input: LeadFormInput, form: LeadFormConfig): LeadFormInput {
  const fields = { ...input };
  for (const key of ["name", "email", "phone", "company"] as const) {
    if (form[key].required && !input[key]?.trim()) throw new BadRequestError(`${form[key].label} is required`);
    if (key !== "name" && !form[key].enabled) delete fields[key];
  }
  return fields;
}
