// Type-only bridge for the Admin UI, imported with `import type` as `@janua/api/admin-contract`.
// Temporary: it goes away once the Admin UI uses a client generated from the API contract.
export type { ConversationMessage } from "./conversation/conversation-types.js";
export type { BusinessInfo, QaPair } from "./knowledge/knowledge-types.js";
export type { LeadRecord } from "./lead/lead-types.js";
