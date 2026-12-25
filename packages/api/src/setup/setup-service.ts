import type { AdminAuthService } from "../admin-auth/admin-auth-service.js";
import type { AppConfig } from "../common/config/config-types.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import type { LeadService } from "../lead/lead-service.js";
import type { LeadSettingsService } from "../lead/lead-settings-service.js";
import type { SiteService } from "../site/site-service.js";
import type { SetupDao } from "./setup-dao.js";
import type { SetupStatus } from "./setup-types.js";

export type SetupService = ReturnType<typeof createSetupService>;

/** What is done of the first steps. All of it is read from the state of the other domains: nothing is ticked by hand. */
export function createSetupService({
  setupDao,
  adminAuthService,
  knowledgeService,
  siteService,
  leadService,
  leadSettingsService,
  dailyCountService,
  config,
}: {
  setupDao: SetupDao;
  adminAuthService: AdminAuthService;
  knowledgeService: KnowledgeService;
  siteService: SiteService;
  leadService: LeadService;
  leadSettingsService: LeadSettingsService;
  dailyCountService: DailyCountService;
  config: AppConfig;
}) {
  let defaultCredentials: boolean | undefined;

  /** Kept, because the check hashes a password, which is slow on purpose, and only a restart can change the answer. */
  function usesDefaultCredentials(): boolean {
    defaultCredentials ??= adminAuthService.usingDefaultCredentials();
    return defaultCredentials;
  }

  /** The count stays when a lead is deleted. The leads are for those from before Janua counted. */
  function hasLead(): boolean {
    if (dailyCountService.hasCounted("lead_captured")) return true;
    return Object.values(leadService.countByStatus()).some((total) => total > 0);
  }

  return {
    /** Call it after the Admin account was set up. */
    getStatus(): SetupStatus {
      return {
        isDismissed: setupDao.isDismissed(),
        usesDefaultCredentials: usesDefaultCredentials(),
        hasOwnBusinessInfo: knowledgeService.hasOwnBusinessInfo(),
        hasOwnKnowledge: knowledgeService.hasOwnKnowledge(),
        hasLead: hasLead(),
        widgetOrigin: siteService.getWidgetOrigin(),
        allowedOrigins: config.allowedOrigins,
        hasNotifications: leadSettingsService.getWebhookUrl() !== "",
      };
    },

    setDismissed(isDismissed: boolean): void {
      setupDao.setDismissed(isDismissed);
    },
  };
}
