import { randomUUID } from "node:crypto";
import type { AppConfig } from "../common/config/config-types.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import { DEMO_BUSINESS_INFO } from "../knowledge/knowledge-types.js";
import { DEFAULT_LEAD_FORM_CONFIG } from "../lead/lead-types.js";
import type { SettingsDao } from "./settings-dao.js";
import type { AdminSettings, PublicWidgetConfig, SiteSettings } from "./site-types.js";

const DEVELOPMENT_SITE_TOKEN = "dev-site-token";

export type SiteService = ReturnType<typeof createSiteService>;

export function createSiteService({
  settingsDao,
  knowledgeService,
  config,
}: {
  settingsDao: SettingsDao;
  knowledgeService: KnowledgeService;
  config: AppConfig;
}) {
  function getSiteSettings(requestUrl: string): SiteSettings {
    const baseUrl = config.publicBaseUrl || new URL(requestUrl).origin;
    const widgetScriptUrl = `${baseUrl}/api/widget.js`;
    const siteToken = settingsDao.get("site_token") ?? "";
    return {
      baseUrl,
      widgetScriptUrl,
      embedCode: `<script
  src="${widgetScriptUrl}"
  data-token="${siteToken}"
  defer
></script>`,
    };
  }

  return {
    /** Throws UnauthorizedError (SITE_TOKEN_INVALID) unless the token is this site's. */
    assertSiteToken(siteToken: string | undefined): void {
      if (!siteToken || siteToken !== settingsDao.get("site_token")) {
        throw new UnauthorizedError("SITE_TOKEN_INVALID", "Invalid site token");
      }
    },

    /** Returns the site token, creating one on the first run. */
    ensureSiteToken(): string {
      const current = settingsDao.get("site_token");
      if (current) {
        if (config.production && current === DEVELOPMENT_SITE_TOKEN) {
          console.warn(
            "Janua warning: production is using the default dev-site-token. To replace it, delete the site_token row from the settings table, restart, and update the embedded snippets.",
          );
        }
        return current;
      }

      const next = config.production ? randomUUID() : DEVELOPMENT_SITE_TOKEN;
      settingsDao.set("site_token", next);
      return next;
    },

    /** The token the demo page embeds. */
    getDemoSiteToken(): string {
      return settingsDao.get("site_token") ?? DEVELOPMENT_SITE_TOKEN;
    },

    getWidgetConfig(): PublicWidgetConfig {
      return {
        color: settingsDao.get("widget.color") ?? "#4F46E5",
        position: (settingsDao.get("widget.position") as PublicWidgetConfig["position"]) ?? "bottom-right",
        greeting: settingsDao.get("widget.greeting") ?? "Hi! How can I help today?",
        avatarUrl: settingsDao.get("widget.avatar_url") ?? "",
        darkMode: (settingsDao.get("widget.dark_mode") as PublicWidgetConfig["darkMode"]) ?? "auto",
        siteName: widgetSiteName(knowledgeService.getBusinessInfo().businessName),
        leadForm: DEFAULT_LEAD_FORM_CONFIG,
      };
    },

    getSiteSettings,

    getAdminSettings(requestUrl: string): AdminSettings {
      return {
        businessInfo: knowledgeService.getBusinessInfo(),
        site: getSiteSettings(requestUrl),
        runtime: {
          nodeEnv: config.production ? "production" : "development",
          publicBaseUrl: config.publicBaseUrl,
          databaseConfigured: Boolean(config.databasePath),
          rateLimitEnabled: config.rateLimit.enabled,
          trustProxy: config.rateLimit.trustProxy,
          securityHeadersEnabled: config.securityHeadersEnabled,
          conversationCleanupEnabled: config.conversationCleanup.enabled,
        },
        secrets: {},
      };
    },
  };
}

/** The widget title: the business name, or a neutral one while the demo business is in place. */
function widgetSiteName(businessName: string): string {
  const name = businessName.trim();
  return !name || name === DEMO_BUSINESS_INFO.businessName ? "Chat with us" : name;
}
