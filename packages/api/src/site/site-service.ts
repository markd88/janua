import { randomUUID } from "node:crypto";
import type { AppConfig } from "../common/config/config-types.js";
import { UnauthorizedError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import type { KnowledgeService } from "../knowledge/knowledge-service.js";
import { DEMO_BUSINESS_INFO } from "../knowledge/knowledge-types.js";
import { buildLeadForm } from "../lead/lead-types.js";
import type { SettingsDao } from "./settings-dao.js";
import { readStoredWidgetSettings } from "./widget-settings-util.js";
import {
  widgetFirstSeenSchema,
  type AdminSettings,
  type AdminWidgetSettings,
  type PublicWidgetConfig,
  type SiteSettings,
  type WidgetSettings,
} from "./site-types.js";

const DEVELOPMENT_SITE_TOKEN = "dev-site-token";
const WIDGET_SETTINGS_KEY = "widget.settings";
const WIDGET_FIRST_SEEN_KEY = "widget.first_seen";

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
  let hasLoggedInvalidSettings = false;

  /** The saved settings, with the default in place of anything stored that breaks a rule. */
  function getWidgetSettings(): WidgetSettings {
    const { settings, error, invalidFields } = readStoredWidgetSettings(settingsDao.get(WIDGET_SETTINGS_KEY));
    // Once, not on every request for the widget's config.
    if (error && !hasLoggedInvalidSettings) {
      hasLoggedInvalidSettings = true;
      logFailure("widget_settings.invalid", error, { fields: invalidFields });
    }
    return settings;
  }

  /** The first website on which the widget was loaded. Null until then, also when the stored value cannot be read. */
  function getWidgetOrigin(): string | null {
    const stored = settingsDao.get(WIDGET_FIRST_SEEN_KEY);
    if (stored === undefined) return null;
    try {
      return widgetFirstSeenSchema.parse(JSON.parse(stored)).origin;
    } catch {
      return null;
    }
  }

  function getSiteName(): string {
    return widgetSiteName(knowledgeService.getBusinessInfo().businessName);
  }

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

    getWidgetSettings,

    getWidgetOrigin,

    /**
     * Stores the first website on which the widget was loaded, once. After that, a call costs one read.
     * Never throws: the widget works without it.
     */
    noteWidgetSeen(origin: string): void {
      try {
        if (getWidgetOrigin() !== null) return;
        settingsDao.set(WIDGET_FIRST_SEEN_KEY, JSON.stringify({ origin, at: new Date().toISOString() }));
      } catch (error) {
        logFailure("widget_seen.failed", error);
      }
    },

    getAdminWidgetSettings(): AdminWidgetSettings {
      return { settings: getWidgetSettings(), siteName: getSiteName() };
    },

    saveWidgetSettings(settings: WidgetSettings): void {
      settingsDao.set(WIDGET_SETTINGS_KEY, JSON.stringify(settings));
    },

    getWidgetConfig(): PublicWidgetConfig {
      const { leadForm, ...settings } = getWidgetSettings();
      return {
        ...settings,
        siteName: getSiteName(),
        leadForm: buildLeadForm(leadForm),
      };
    },

    getSiteSettings,

    getAdminSettings(requestUrl: string): AdminSettings {
      return {
        businessInfo: knowledgeService.getBusinessInfo(),
        site: getSiteSettings(requestUrl),
        runtime: {
          version: config.version,
          isRelease: config.isRelease,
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
