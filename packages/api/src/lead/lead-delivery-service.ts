import { failureDetails, logFailure } from "../common/error/log-failure.js";
import type { JobService } from "../job/job-service.js";
import type { JobKind, JobResult } from "../job/job-types.js";
import type { LeadDao } from "./lead-dao.js";
import type { LeadNotificationService, SendResult } from "./lead-notification-service.js";

const KIND = "lead_delivery" satisfies JobKind;

/** How long to wait after the first failed attempt, the second and so on. After one more, the delivery has failed. */
const RETRY_WAITS_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];

export type LeadDeliveryService = ReturnType<typeof createLeadDeliveryService>;

/**
 * Sends the leads in the queue to the webhook, and tries again after a failure that may pass. The key of a job is the
 * ID of the lead.
 *
 * A delivery that is cut off by a crash is attempted again at the next start: a receiver gets every lead at least once,
 * and seldom twice.
 */
export function createLeadDeliveryService({
  leadDao,
  leadNotificationService,
  jobService,
}: {
  leadDao: LeadDao;
  leadNotificationService: LeadNotificationService;
  jobService: JobService;
}) {
  const hasWebhook = leadNotificationService.kind !== "none";

  /** One attempt, with the lead as it is stored now, which can be newer than the job. */
  async function deliver(leadId: string): Promise<JobResult> {
    // Only when the queue could not be emptied at the start.
    if (!hasWebhook) {
      return { mayRetry: false, store: () => void leadDao.updateNotification(leadId, "not_configured") };
    }
    const result = await send(leadId);
    // Deleted by a program that knows nothing of the queue.
    if (!result) return { mayRetry: false };
    return {
      mayRetry: !result.isSent && result.isTemporary,
      store({ isOwed }) {
        const ended = result.isSent ? "sent" : "failed";
        leadDao.updateNotification(leadId, isOwed ? "pending" : ended, result.isSent ? undefined : result.error);
      },
    };
  }

  /**
   * Undefined when there is no such lead. Never rejects: an error of Janua's own counts as a failed attempt, so that the
   * merchant sees it on the lead, and a lead that always causes one ends as `failed`.
   */
  async function send(leadId: string): Promise<SendResult | undefined> {
    try {
      const lead = leadDao.get(leadId);
      return lead && (await leadNotificationService.send(lead));
    } catch (error) {
      logFailure("job.interrupted", error, { kind: KIND, key: leadId });
      const { code, errorType } = failureDetails(error);
      return { isSent: false, isTemporary: true, error: `Webhook delivery failed: ${code ?? errorType}` };
    }
  }

  /**
   * Makes the queue and the leads agree. A lead can be pending without a job after someone changed the database by hand,
   * for example. Without a webhook, which the merchant may have taken away, nothing is owed any more.
   */
  function prepare(): void {
    if (hasWebhook) {
      jobService.addMissing(KIND, leadDao.listPendingIds());
      return;
    }
    leadDao.inTransaction(() => {
      jobService.clear(KIND);
      leadDao.giveUpPendingNotifications();
    });
  }

  jobService.register(KIND, {
    run: ({ key }) => deliver(key),
    retryWaitMs: (attempts) => RETRY_WAITS_MS[attempts],
    onStop: "wait",
    prepare,
  });

  return {
    /**
     * Queues the lead for a delivery that is due at once. One that is in the queue already starts over, because its
     * details are new. During an attempt, the lead is sent once more after it.
     * Call it in the transaction that stores the lead.
     */
    enqueue(leadId: string): void {
      jobService.enqueue(KIND, leadId);
    },

    /** Whether the lead waits for an attempt, or one is running. */
    isQueued(leadId: string): boolean {
      return jobService.has(KIND, leadId);
    },

    /** Call it in the transaction that deletes the lead. */
    cancel(leadId: string): void {
      jobService.cancel(KIND, leadId);
    },
  };
}
