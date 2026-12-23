import { Hono } from "hono";
import { adminRateLimitKey, createAdminAuthApi } from "./admin-auth/admin-auth-api.js";
import { createAdminAuthService } from "./admin-auth/admin-auth-service.js";
import { createChatApi, createChatRateLimitKeyResolver } from "./chat/chat-api.js";
import { createChatService } from "./chat/chat-service.js";
import type { LlmClient } from "./clients/llm/llm-types.js";
import type { AppConfig } from "./common/config/config-types.js";
import { registerErrorHandler } from "./common/error/error-handler.js";
import { createPublicCorsMiddleware } from "./common/http/cors.js";
import { createRateLimitMiddleware } from "./common/http/rate-limit.js";
import { createRequestLoggingMiddleware } from "./common/http/request-logging.js";
import { createSecurityHeadersMiddleware } from "./common/http/security-headers.js";
import { AgentTraceLogger } from "./common/trace/agent-trace.js";
import { createConversationApi } from "./conversation/conversation-api.js";
import { createConversationService } from "./conversation/conversation-service.js";
import type { JanuaStore } from "./db/store.js";
import { createKnowledgeApi } from "./knowledge/knowledge-api.js";
import { createKnowledgeService } from "./knowledge/knowledge-service.js";
import { createLeadApi } from "./lead/lead-api.js";
import { createLeadService, deliverLeadWebhook } from "./lead/lead-service.js";
import type { LeadNotifier } from "./lead/lead-types.js";
import { createSiteApi } from "./site/site-api.js";
import { createSiteService } from "./site/site-service.js";

export interface AppDependencies {
  config: AppConfig;
  store: JanuaStore;
  llm: LlmClient;
  /** Sends new leads to the configured webhook. Tests replace it. */
  notify?: LeadNotifier;
  requestLogging?: boolean;
}

export function createApp({ config, store, llm, notify = deliverLeadWebhook, requestLogging }: AppDependencies): Hono {
  const { rateLimit, chatRateLimit, adminRateLimit } = config;
  const { webhookUrl } = config.leadCapture;
  const trace = new AgentTraceLogger({
    enabled: config.trace.enabled,
    includeRaw: config.trace.raw,
    logPath: config.trace.path,
  });
  const adminAuthService = createAdminAuthService({ store, config });
  const siteService = createSiteService({ store, config });
  const knowledgeService = createKnowledgeService({ store });
  const conversationService = createConversationService({ store });
  const leadService = createLeadService({ store, siteService, conversationService, notify, webhookUrl });
  const chatService = createChatService({ llm, siteService, knowledgeService, conversationService, config, trace });
  adminAuthService.ensureAccount();

  const app = new Hono();
  registerErrorHandler(app);
  if (requestLogging) app.use("*", createRequestLoggingMiddleware());
  app.use("*", createSecurityHeadersMiddleware({ enabled: config.securityHeadersEnabled }));

  // The endpoints the widget calls from other sites.
  const publicCors = createPublicCorsMiddleware(config.allowedOrigins);
  app.use("/api/widget.js", publicCors);
  for (const path of ["/api/widget-config", "/api/conversation/restore", "/api/lead"]) {
    app.use(path, publicCors, createRateLimitMiddleware(rateLimit));
  }
  const chatRateLimitKey = createChatRateLimitKeyResolver(chatRateLimit.trustProxy);
  app.use("/api/chat", publicCors, createRateLimitMiddleware(chatRateLimit, chatRateLimitKey));

  app.use("/api/admin/*", createRateLimitMiddleware(adminRateLimit, adminRateLimitKey));

  // First, because it guards the admin routes of the APIs mounted after it.
  app.route("/", createAdminAuthApi({ adminAuthService, config }));
  app.route("/", createSiteApi({ siteService, config }));
  app.route("/", createKnowledgeApi({ knowledgeService }));
  app.route("/", createConversationApi({ conversationService, siteService }));
  app.route("/", createLeadApi({ leadService }));
  app.route("/", createChatApi({ chatService }));
  return app;
}
