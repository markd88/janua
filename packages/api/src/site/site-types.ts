import type { BusinessInfo } from "../knowledge/knowledge-types.js";
import type { LeadFormConfig } from "../lead/lead-types.js";

export interface PublicWidgetConfig {
  color: string;
  position: "bottom-right" | "bottom-left";
  greeting: string;
  avatarUrl: string;
  darkMode: "auto" | "light" | "dark";
  siteName: string;
  leadForm: LeadFormConfig;
}

export interface SiteSettings {
  baseUrl: string;
  widgetScriptUrl: string;
  embedCode: string;
}

export interface AdminSettings {
  businessInfo: BusinessInfo;
  site: SiteSettings;
  runtime: {
    nodeEnv: "production" | "development";
    publicBaseUrl: string;
    databaseConfigured: boolean;
    rateLimitEnabled: boolean;
    trustProxy: boolean;
    securityHeadersEnabled: boolean;
    conversationCleanupEnabled: boolean;
  };
  secrets: Record<string, never>;
}
