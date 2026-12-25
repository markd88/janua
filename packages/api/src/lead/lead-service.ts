import { chatBody, webhookKind } from "../clients/webhook/webhook-format.js";
import { BadRequestError, ConflictError, NotFoundError } from "../common/error/app-error.js";
import { failureDetails, logFailure } from "../common/error/log-failure.js";
import type { Page, PaginationInput } from "../common/http/pagination.js";
import type { ConversationService } from "../conversation/conversation-service.js";
import type { SiteService } from "../site/site-service.js";
import { toCsv } from "./lead-csv-util.js";
import type { LeadDao } from "./lead-dao.js";
import { leadMessage } from "./lead-message-util.js";
import {
  buildLeadForm,
  type LeadCapturedEvent,
  type LeadCaptureResult,
  type LeadCounts,
  type LeadDelivery,
  type LeadFilter,
  type LeadFormConfig,
  type LeadFormInput,
  type LeadNotifications,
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
  /** Messages in a chat have no link to the Admin when this is empty. */
  publicBaseUrl: string;
}

export type LeadService = ReturnType<typeof createLeadService>;

export function createLeadService({
  leadDao,
  siteService,
  conversationService,
  notify,
  webhookUrl,
  publicBaseUrl,
}: LeadServiceDependencies) {
  const kind = webhookKind(webhookUrl);
  /** The deliveries in the background that have not ended. */
  const deliveries = new Set<Promise<void>>();

  function capture(input: LeadFormInput): LeadCaptureResult {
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
      notificationStatus: kind === "none" ? "not_configured" : "pending",
      createdAt: new Date().toISOString(),
    });
    if (kind !== "none") startDelivery(lead);
    return result;
  }

  /**
   * Sends the stored lead in the background. When a visitor submits again before the first delivery has ended, both
   * go on, and the lead keeps the result of the one that ends last. In between it has the result of the other one, so
   * it is not pending any more.
   */
  function startDelivery(lead: LeadRecord): void {
    const delivery = deliver(lead).finally(() => deliveries.delete(delivery));
    deliveries.add(delivery);
  }

  /** Never rejects. */
  async function deliver(lead: LeadRecord): Promise<void> {
    const { status, error } = await send(lead);
    try {
      // Changes nothing when the lead was deleted in the meantime.
      leadDao.updateNotification(lead.id, status, error);
    } catch (cause) {
      // The lead stays pending, so it is sent again at the next start.
      logFailure("lead.notification_not_saved", cause, { leadId: lead.id });
    }
  }

  /** Never rejects: a failure is logged and returned, without the webhook URL. */
  async function send(lead: LeadRecord, options: { isTest?: boolean } = {}): Promise<LeadDelivery> {
    if (kind === "none") return { status: "not_configured" };
    try {
      const payload =
        kind === "webhook"
          ? leadCapturedEvent(lead, options)
          : chatBody(kind, leadMessage(lead, { kind, publicBaseUrl }));
      await notify(webhookUrl, payload);
      return { status: "sent" };
    } catch (error) {
      // Not error.message: it can hold the webhook URL, which may contain a secret.
      const { errorType, status, code } = failureDetails(error);
      const message = `Webhook delivery failed: ${status ? `HTTP ${status}` : (code ?? errorType)}`;
      logFailure("lead.webhook_failed", error, { leadId: lead.id, error: message });
      return { status: "failed", error: message };
    }
  }

  return {
    /**
     * Saves the visitor's form and notes the submission in the conversation. The webhook is notified in the background,
     * so that a slow receiver does not keep the visitor waiting.
     */
    submit(input: LeadFormInput & { siteToken: string; visitorId: string }): LeadCaptureResult {
      const { siteToken, conversationId, visitorId } = input;
      siteService.assertSiteToken(siteToken);
      const fields = applyLeadForm(input, buildLeadForm(siteService.getWidgetSettings().leadForm));
      conversationService.ensure({ conversationId, visitorId });

      const result = capture(fields);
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

    /**
     * Call at startup: sends the leads whose delivery had not ended when the server stopped, in the background. The
     * receiver may get one of them twice, which is better than never. Never throws: the server can do without them
     * until its next start.
     */
    resumePendingDeliveries(): void {
      try {
        for (const lead of leadDao.listPending()) {
          if (kind === "none") leadDao.updateNotification(lead.id, "not_configured");
          else startDelivery(lead);
        }
      } catch (error) {
        logFailure("lead.resume_failed", error);
      }
    },

    /** Resolves once no delivery is running in the background, also none that started while waiting. Never rejects. */
    async whenDeliveriesSettle(): Promise<void> {
      while (deliveries.size > 0) await Promise.all(deliveries);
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

    getNotifications(): LeadNotifications {
      return { kind };
    },

    /** Sends a sample lead the way a real one goes, and stores nothing. */
    sendTestNotification(): Promise<LeadDelivery> {
      return send(sampleLead(), { isTest: true });
    },

    /** Sends the stored lead again and records the result on it. Throws ConflictError when no webhook is configured. */
    async resendNotification(id: string): Promise<LeadRecord> {
      const lead = leadDao.get(id);
      if (!lead) throw new NotFoundError("Lead not found");
      if (kind === "none") throw new ConflictError("Lead notifications are not set up");

      const { status, error } = await send(lead);
      const updated = leadDao.updateNotification(id, status, error);
      // Deleted in the meantime.
      if (!updated) throw new NotFoundError("Lead not found");
      return updated;
    },
  };
}

function leadCapturedEvent(lead: LeadRecord, { isTest }: { isTest?: boolean }): LeadCapturedEvent {
  return { event: "lead.captured", ...(isTest && { test: true }), occurredAt: new Date().toISOString(), lead };
}

function sampleLead(): LeadRecord {
  return {
    id: "test",
    conversationId: null,
    name: "Test lead",
    message: "This is a test from Janua.",
    source: "janua-widget",
    status: "new",
    notificationStatus: "pending",
    createdAt: new Date().toISOString(),
  };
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
