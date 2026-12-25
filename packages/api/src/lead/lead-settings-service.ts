import { assertSafeWebhookUrl, UnsafeWebhookUrlError } from "../clients/webhook/webhook-client.js";
import type { OldSetting } from "../common/config/config-types.js";
import { logMovedSetting } from "../common/config/moved-setting-log.js";
import { BadRequestError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import type { LeadSettingsDao } from "./lead-settings-dao.js";
import { MAX_WEBHOOK_URL_LENGTH, storedLeadNotificationsSchema } from "./lead-types.js";

export type LeadSettingsService = ReturnType<typeof createLeadSettingsService>;

/** Where leads are sent. The address holds a secret, so no error and no log line may have it. */
export function createLeadSettingsService({
  leadSettingsDao,
  allowPrivateNetwork,
}: {
  leadSettingsDao: LeadSettingsDao;
  allowPrivateNetwork: boolean;
}) {
  let hasLoggedInvalidSettings = false;

  /** Why the address cannot be used, or undefined if it can. Not the caught error, which can quote the address. */
  function reasonToRefuse(url: string): string | undefined {
    if (url.length > MAX_WEBHOOK_URL_LENGTH) return `Must have at most ${MAX_WEBHOOK_URL_LENGTH} characters`;
    try {
      assertSafeWebhookUrl(url, { allowPrivateNetwork });
      return undefined;
    } catch (error) {
      if (error instanceof UnsafeWebhookUrlError) return error.message;
      return "Enter an address that starts with http:// or https://";
    }
  }

  function setWebhookUrl(url: string): void {
    leadSettingsDao.set(JSON.stringify({ webhookUrl: url }));
  }

  return {
    /** Read each time. Empty when leads are sent nowhere, also when the stored value is broken, which is logged once. */
    getWebhookUrl(): string {
      const json = leadSettingsDao.get();
      if (json === undefined) return "";
      try {
        return storedLeadNotificationsSchema.parse(JSON.parse(json)).webhookUrl;
      } catch (error) {
        if (!hasLoggedInvalidSettings) {
          hasLoggedInvalidSettings = true;
          logFailure("lead_notifications.invalid", error, { fields: ["webhookUrl"] });
        }
        return "";
      }
    },

    /** The address as it is to be stored. Throws BadRequestError, whose message never holds the address. */
    checkWebhookUrl(input: string | null): string {
      const url = input?.trim() ?? "";
      const reason = url && reasonToRefuse(url);
      if (reason) throw new BadRequestError(`webhookUrl: ${reason}`);
      return url;
    },

    /** Takes what `checkWebhookUrl` returned. */
    setWebhookUrl,

    /**
     * Call it at startup, before the background work starts. Writes the row if there is none, also an empty one: the row
     * is the sign that nothing is copied any more, so that an address that the merchant removed does not come back.
     * Only the first of `oldPlaces` can be copied, also when it cannot be used. Each of them is logged.
     */
    adoptOldWebhookUrl(oldPlaces: OldSetting<string>[]): void {
      let ignored = oldPlaces;
      if (leadSettingsDao.get() === undefined) {
        const [first, ...others] = oldPlaces;
        const isUsable = first !== undefined && reasonToRefuse(first.value) === undefined;
        setWebhookUrl(isUsable ? first.value : "");
        if (first) logMovedSetting(first.place, isUsable ? "copied" : "invalid");
        ignored = others;
      }
      for (const { place } of ignored) logMovedSetting(place, "ignored");
    },
  };
}
