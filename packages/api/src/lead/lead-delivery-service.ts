import { failureDetails, logFailure } from "../common/error/log-failure.js";
import type { LeadDao } from "./lead-dao.js";
import type { LeadDeliveryDao, QueuedDelivery } from "./lead-delivery-dao.js";
import type { LeadNotificationService, SendResult } from "./lead-notification-service.js";

/** How long to wait after the first failed attempt, the second and so on. After one more, the delivery has failed. */
const RETRY_WAITS_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];
const MAX_RETRY_WAIT_MS = Math.max(...RETRY_WAITS_MS);

/** How long the worker does nothing after an error of its own, such as a full disk. */
const PAUSE_AFTER_ERROR_MS = 10_000;

export interface DeliveryClock {
  /** Milliseconds since 1970. */
  now(): number;
  /** Calls `work` once, after `delayMs`. Returns a function that cancels it. */
  setTimer(work: () => void, delayMs: number): () => void;
}

const systemClock: DeliveryClock = {
  now: () => Date.now(),
  setTimer(work, delayMs) {
    // A delivery that is not due yet does not keep the process alive.
    const timer = setTimeout(work, delayMs).unref();
    return () => clearTimeout(timer);
  },
};

interface Attempt {
  delivery: QueuedDelivery;
  /** Set once the attempt has ended, until the result is stored. */
  result?: SendResult;
  /** The visitor submitted again after the attempt began, so the receiver does not have the newest details. */
  isOutdated: boolean;
}

export type LeadDeliveryService = ReturnType<typeof createLeadDeliveryService>;

/**
 * Sends the leads in the queue to the webhook, one at a time, and tries again after a failure that may pass.
 *
 * The queue is in the database, and a delivery leaves it only when its result is stored. So one whose attempt is cut
 * off by a crash is attempted again at the next start: a receiver gets every lead at least once, and seldom twice.
 */
export function createLeadDeliveryService({
  leadDao,
  leadDeliveryDao,
  leadNotificationService,
  clock = systemClock,
}: {
  leadDao: LeadDao;
  leadDeliveryDao: LeadDeliveryDao;
  leadNotificationService: LeadNotificationService;
  clock?: DeliveryClock;
}) {
  let isStarted = false;
  let isStopped = false;
  let isRunning = false;
  /** Until its timer ends, nothing wakes the worker. */
  let isPaused = false;
  let running = Promise.resolve();
  let current: Attempt | undefined;
  let cancelTimer: (() => void) | undefined;

  const isoTime = (ms: number) => new Date(ms).toISOString();

  function wake(): void {
    if (!isStarted || isStopped || isRunning || isPaused) return;
    cancelTimer?.();
    cancelTimer = undefined;
    isRunning = true;
    running = run();
  }

  function sleep(ms: number): void {
    // Never longer than the longest wait, in case the system's clock was set back.
    cancelTimer = clock.setTimer(
      () => {
        isPaused = false;
        wake();
      },
      Math.min(ms, MAX_RETRY_WAIT_MS),
    );
  }

  /** Works until nothing is due. Never rejects. `isRunning` ends in the same step as the last look at the queue. */
  async function run(): Promise<void> {
    try {
      while (!isStopped) {
        // One whose result could not be stored comes first, and is not sent again.
        current ??= takeDue();
        if (!current) break;
        current.result ??= await send(current.delivery);
        store(current, current.result);
        current = undefined;
      }
    } catch (error) {
      logFailure("lead.delivery_interrupted", error, { leadId: current?.delivery.leadId });
      if (!isStopped) {
        isPaused = true;
        sleep(PAUSE_AFTER_ERROR_MS);
      }
    }
    isRunning = false;
  }

  /** The next delivery if it is due. Otherwise sets the timer for it. */
  function takeDue(): Attempt | undefined {
    const delivery = leadDeliveryDao.next();
    if (!delivery) return undefined;
    const waitMs = Date.parse(delivery.nextAttemptAt) - clock.now();
    if (waitMs > 0) {
      sleep(waitMs);
      return undefined;
    }
    // Also when the time cannot be read: the attempt replaces it.
    return { delivery, isOutdated: false };
  }

  /**
   * Sends the lead as it is stored now, which can be newer than the delivery. Never rejects: an error of Janua's own
   * counts as a failed attempt, so that a lead that always causes one does not hold up the others.
   */
  async function send({ leadId }: QueuedDelivery): Promise<SendResult> {
    try {
      const lead = leadDao.get(leadId);
      // Deleted by a program that does not enforce foreign keys. A final result takes the delivery out of the queue.
      if (!lead) return { isSent: false, isTemporary: false, error: "The lead does not exist" };
      return await leadNotificationService.send(lead);
    } catch (error) {
      logFailure("lead.delivery_interrupted", error, { leadId });
      const { code, errorType } = failureDetails(error);
      return { isSent: false, isTemporary: true, error: `Webhook delivery failed: ${code ?? errorType}` };
    }
  }

  /** Changes nothing when the lead was deleted in the meantime: its delivery went with it. */
  function store({ delivery, isOutdated }: Attempt, result: SendResult): void {
    const { id, leadId, attempts } = delivery;
    const retryWaitMs = !result.isSent && result.isTemporary ? RETRY_WAITS_MS[attempts] : undefined;
    const error = result.isSent ? undefined : result.error;
    leadDao.inTransaction(() => {
      if (isOutdated) {
        // The newer details are owed a delivery of their own, with all its attempts.
        leadDeliveryDao.reschedule(id, { attempts: 0, nextAttemptAt: isoTime(clock.now()) });
        leadDao.updateNotification(leadId, "pending", error);
      } else if (retryWaitMs !== undefined) {
        leadDeliveryDao.reschedule(id, {
          attempts: attempts + 1,
          nextAttemptAt: isoTime(clock.now() + retryWaitMs),
        });
        leadDao.updateNotification(leadId, "pending", error);
      } else {
        leadDeliveryDao.delete(id);
        leadDao.updateNotification(leadId, result.isSent ? "sent" : "failed", error);
      }
    });
  }

  /**
   * Makes the queue and the leads agree at the start. A lead can be pending without a delivery after someone changed the
   * database by hand, for example. Without a webhook, which the merchant may have taken away, nothing is owed any more.
   */
  function repairQueue({ hasWebhook }: { hasWebhook: boolean }): void {
    try {
      if (hasWebhook) {
        leadDeliveryDao.addMissing(isoTime(clock.now()));
        return;
      }
      leadDao.inTransaction(() => {
        leadDeliveryDao.deleteAll();
        leadDao.giveUpPendingNotifications();
      });
    } catch (error) {
      logFailure("lead.delivery_interrupted", error);
    }
  }

  /** Resolves once no attempt is running and none is due. Never rejects. */
  async function whenIdle(): Promise<void> {
    while (isRunning) await running;
  }

  return {
    /**
     * Queues the lead for a delivery that is due at once. One that is in the queue already starts over, because its
     * details are new. During an attempt, the lead is sent once more after it.
     * Call it in the transaction that stores the lead, and `wake` after that.
     */
    enqueue(leadId: string): void {
      leadDeliveryDao.add({ leadId, now: isoTime(clock.now()) });
      if (current?.delivery.leadId === leadId) current.isOutdated = true;
    },

    /** Sends what is due, in the background. */
    wake,

    /** Whether the lead waits for an attempt, or one is running. */
    isQueued(leadId: string): boolean {
      return leadDeliveryDao.has(leadId);
    },

    /** Call once the server is ready. Never throws: the server can do without the worker until its next start. */
    start(): void {
      const hasWebhook = leadNotificationService.kind !== "none";
      repairQueue({ hasWebhook });
      if (!hasWebhook) return;
      isStarted = true;
      wake();
    },

    whenIdle,

    /** Starts no new attempt, and resolves once the one in flight has ended. The rest waits for the next start. */
    async stop(): Promise<void> {
      isStopped = true;
      cancelTimer?.();
      await whenIdle();
    },
  };
}
