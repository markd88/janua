import { webhookKind } from "../clients/webhook/webhook-format.js";
import { BadRequestError, ConflictError, NotFoundError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import type { Page, PaginationInput } from "../common/http/pagination.js";
import type { ConversationService } from "../conversation/conversation-service.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { SiteService } from "../site/site-service.js";
import { toCsv } from "./lead-csv-util.js";
import type { LeadDao } from "./lead-dao.js";
import type { LeadDeliveryService } from "./lead-delivery-service.js";
import type { LeadNotificationService } from "./lead-notification-service.js";
import type { LeadSettingsService } from "./lead-settings-service.js";
import {
  buildLeadForm,
  type FailedDelivery,
  type LeadCaptureResult,
  type LeadCounts,
  type LeadDelivery,
  type LeadFilter,
  type LeadFormConfig,
  type LeadFormInput,
  type LeadNotifications,
  type LeadNotificationsInput,
  type LeadRecord,
  type LeadSort,
  type LeadStatus,
} from "./lead-types.js";
import { webhookHint } from "./webhook-hint-util.js";

const BEING_SENT_MESSAGE = "The notification about this lead is being sent";
const SUBMITTED_USER_MESSAGE = "I just submitted the form.";
const SUBMITTED_ASSISTANT_MESSAGE = "We received your form and will contact you soon.";

export interface LeadServiceDependencies {
  leadDao: LeadDao;
  siteService: SiteService;
  conversationService: ConversationService;
  leadNotificationService: LeadNotificationService;
  leadSettingsService: LeadSettingsService;
  leadDeliveryService: LeadDeliveryService;
  dailyCountService: DailyCountService;
  /** The system's time unless a test sets it. */
  now?: () => Date;
}

interface Resend {
  leadId: string;
  /** The visitor submitted the lead again after this began, so the result of that delivery is the one that counts. */
  isOutdated: boolean;
}

export type LeadService = ReturnType<typeof createLeadService>;

export function createLeadService({
  leadDao,
  siteService,
  conversationService,
  leadNotificationService,
  leadSettingsService,
  leadDeliveryService,
  dailyCountService,
  now = () => new Date(),
}: LeadServiceDependencies) {
  /** The leads that the merchant is sending again right now. */
  const resends = new Set<Resend>();

  function capture(input: LeadFormInput): LeadCaptureResult {
    const hasWebhook = leadNotificationService.getKind() !== "none";
    // Together, so that no lead is pending without a job. The job starts after the transaction.
    const result = leadDao.inTransaction(() => {
      const stored = leadDao.upsert({
        id: crypto.randomUUID(),
        conversationId: input.conversationId,
        name: input.name,
        email: input.email,
        phone: input.phone,
        company: input.company,
        message: input.message,
        source: "janua-widget",
        status: "new",
        notificationStatus: hasWebhook ? "pending" : "not_configured",
        createdAt: new Date().toISOString(),
      });
      if (hasWebhook) leadDeliveryService.enqueue(stored.id);
      return stored;
    });
    for (const resend of resends) if (resend.leadId === result.id) resend.isOutdated = true;
    if (!result.isUpdate) dailyCountService.count("lead_captured");
    return result;
  }

  function assertNotQueued(id: string): void {
    if (leadDeliveryService.isQueued(id)) throw new ConflictError(BEING_SENT_MESSAGE);
  }

  /** One attempt that the merchant waits for, outside the queue. */
  async function sendNow(lead: LeadRecord, options?: { isTest: boolean }): Promise<LeadDelivery> {
    if (leadNotificationService.getKind() === "none") return { status: "not_configured" };
    const result = await leadNotificationService.send(lead, options);
    return result.isSent ? { status: "sent" } : { status: "failed", error: result.error };
  }

  function storeResult(id: string, { status, error, at }: LeadDelivery & { at: string }): LeadRecord | undefined {
    // The address was removed in the meantime, so nothing was tried.
    if (status === "not_configured") return leadDao.updateNotification(id, status);
    return leadDao.recordAttempt(id, { status, error, at });
  }

  function getNotifications(): LeadNotifications {
    const url = leadSettingsService.getWebhookUrl();
    return { kind: webhookKind(url), hasWebhook: url !== "", webhookHint: webhookHint(url) };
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

    listPage(query: LeadFilter & LeadSort, pagination: PaginationInput): Page<LeadRecord> {
      return leadDao.listPage(query, pagination);
    },

    /** The leads that could not be sent and are not tried again, the last attempt first. */
    listFailedDeliveries(input: PaginationInput): Page<FailedDelivery> {
      return leadDao.listFailedDeliveries(input);
    },

    /**
     * Very early versions stored why a delivery failed in the words of the error, which can quote the address for leads.
     * Removes these texts and writes the database anew, once, so that new backups do not hold them. That is done
     * whether or not a lead still has one: the text of a lead that was sent again or deleted can still be in the file.
     * Call it at every start, before anything is served: after a failure, the next start tries again.
     */
    removeOldReasons(): void {
      if (leadDao.hasErasedLeftovers()) return;
      let oldReasonsRemoved: number | undefined;
      try {
        oldReasonsRemoved = leadDao.removeUnknownReasons();
        leadDao.eraseLeftovers();
      } catch (error) {
        // Usually a full disk. Janua works all the same, and the leads must not wait for it.
        logFailure("database.rewrite_failed", error, { oldReasonsRemoved });
        return;
      }
      const event = "database.rewritten";
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event, oldReasonsRemoved }));
    },

    countByStatus(): LeadCounts {
      return leadDao.countByStatus();
    },

    /** Every lead that matches the filter, newest first, as a CSV file. */
    exportCsv(filter: LeadFilter): string {
      return toCsv(leadDao.list(filter));
    },

    delete(id: string): void {
      const isDeleted = leadDao.inTransaction(() => {
        const hadLead = leadDao.delete(id);
        leadDeliveryService.cancel(id);
        return hadLead;
      });
      if (!isDeleted) throw new NotFoundError("Lead not found");
    },

    updateStatus(id: string, status: LeadStatus): LeadRecord {
      const lead = leadDao.updateStatus(id, status);
      if (!lead) throw new NotFoundError("Lead not found");
      return lead;
    },

    getNotifications,

    /**
     * Sets or removes the address for leads. The next attempt of a lead that waits goes to the new one. Without an
     * address, nothing is owed any more. Throws BadRequestError, whose message never holds the address.
     */
    setNotifications({ webhookUrl }: LeadNotificationsInput): LeadNotifications {
      const url = leadSettingsService.checkWebhookUrl(webhookUrl);
      leadDao.inTransaction(() => {
        leadSettingsService.setWebhookUrl(url);
        if (!url) leadDeliveryService.giveUpAll();
      });
      return getNotifications();
    },

    /** Sends a sample lead the way a real one goes, and stores nothing. */
    sendTestNotification(): Promise<LeadDelivery> {
      return sendNow(sampleLead(), { isTest: true });
    },

    /**
     * Sends the stored lead again and records the result on it, unless the visitor submitted it again in the meantime:
     * then the lead keeps the result of that delivery. Throws ConflictError when no webhook is configured, while the
     * lead has a delivery in the queue, or while it is already being sent again.
     */
    async resendNotification(id: string): Promise<LeadRecord> {
      const lead = leadDao.get(id);
      if (!lead) throw new NotFoundError("Lead not found");
      if (leadNotificationService.getKind() === "none") throw new ConflictError("Lead notifications are not set up");
      assertNotQueued(id);
      if ([...resends].some(({ leadId }) => leadId === id)) throw new ConflictError(BEING_SENT_MESSAGE);

      const resend: Resend = { leadId: id, isOutdated: false };
      resends.add(resend);
      try {
        const { status, error } = await sendNow(lead);
        const at = now().toISOString();
        // The delivery of a newer submission has not ended yet.
        assertNotQueued(id);
        const updated = resend.isOutdated ? leadDao.get(id) : storeResult(id, { status, error, at });
        // Deleted in the meantime.
        if (!updated) throw new NotFoundError("Lead not found");
        return updated;
      } finally {
        resends.delete(resend);
      }
    },
  };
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
