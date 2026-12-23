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
