import { randomUUID } from "node:crypto";
import type { AppConfig } from "../common/config/config-types.js";
import type { JanuaStore } from "../db/store.js";
import type { AdminSettings, PublicWidgetConfig, SiteSettings } from "./site-types.js";

const DEVELOPMENT_SITE_TOKEN = "dev-site-token";

export type SiteService = ReturnType<typeof createSiteService>;

export function createSiteService({ store, config }: { store: JanuaStore; config: AppConfig }) {
  function getSiteSettings(requestUrl: string): SiteSettings {
    const baseUrl = config.publicBaseUrl || new URL(requestUrl).origin;
    const widgetScriptUrl = `${baseUrl}/api/widget.js`;
    const siteToken = store.getSetting("site_token") ?? "";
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
      store.assertSiteToken(siteToken);
    },

    /** Returns the site token, creating one on the first run. */
    ensureSiteToken(): string {
      const current = store.getSetting("site_token");
      if (current) {
        if (config.production && current === DEVELOPMENT_SITE_TOKEN) {
          console.warn(
            "Janua warning: production is using the default dev-site-token. Rotate it from Admin Site Install after updating embedded widgets.",
          );
        }
        return current;
      }

      const next = config.production ? randomUUID() : (current ?? DEVELOPMENT_SITE_TOKEN);
      store.setSetting("site_token", next);
      return next;
    },

    /** The token the demo page embeds. */
    getDemoSiteToken(): string {
      return store.getSetting("site_token") ?? DEVELOPMENT_SITE_TOKEN;
    },

    getWidgetConfig(): PublicWidgetConfig {
      return store.getPublicWidgetConfig();
    },

    getSiteSettings,

    getAdminSettings(requestUrl: string): AdminSettings {
      return {
        businessInfo: store.getBusinessInfo(),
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
