import type { OpenAPIHono } from "@hono/zod-openapi";
import {
  ADMIN_LOGIN_PATH,
  createAdminAuthApi,
  createAdminLoginRateLimitKeyResolver,
  createAdminRateLimitKeyResolver,
  createSameOriginMiddleware,
} from "./admin-auth/admin-auth-api.js";
import { createAdminAuthDao } from "./admin-auth/admin-auth-dao.js";
import { createAdminAuthService } from "./admin-auth/admin-auth-service.js";
import { createBackupApi } from "./backup/backup-api.js";
import { createBackupDao } from "./backup/backup-dao.js";
import { createBackupService } from "./backup/backup-service.js";
import { createAssistantSettingsApi } from "./chat/assistant-settings-api.js";
import { createAssistantSettingsDao } from "./chat/assistant-settings-dao.js";
import { createAssistantSettingsService } from "./chat/assistant-settings-service.js";
import { createChatApi, createChatRateLimitKeyResolver } from "./chat/chat-api.js";
import { createChatService } from "./chat/chat-service.js";
import { crawlerUserAgent } from "./clients/crawler/crawler-client.js";
import { createThreadedCrawler } from "./clients/crawler/threaded-crawler.js";
import type { LlmClient } from "./clients/llm/llm-types.js";
import { reportModelFailures } from "./clients/llm/report-model-failures.js";
import { deliverWebhook } from "./clients/webhook/webhook-client.js";
import type { AppConfig } from "./common/config/config-types.js";
import { registerErrorHandler } from "./common/error/error-handler.js";
import { createApiRouter } from "./common/http/api-router.js";
import { createBodyLimitMiddleware } from "./common/http/body-limit.js";
import { createPublicCorsMiddleware } from "./common/http/cors.js";
import { createRateLimitMiddleware } from "./common/http/rate-limit.js";
import { createPatternLoggingMiddleware, createRequestLoggingMiddleware } from "./common/http/request-logging.js";
import { createSecurityHeadersMiddleware } from "./common/http/security-headers.js";
import { AgentTraceLogger } from "./common/trace/agent-trace.js";
import { createConversationApi } from "./conversation/conversation-api.js";
import { createConversationDao } from "./conversation/conversation-dao.js";
import { createConversationService } from "./conversation/conversation-service.js";
import { createDailyCountDao } from "./daily-count/daily-count-dao.js";
import { createDailyCountService } from "./daily-count/daily-count-service.js";
import type { Database } from "./db/database.js";
import { createAnswerTimeDao } from "./insight/answer-time-dao.js";
import { createInsightApi } from "./insight/insight-api.js";
import { createInsightService } from "./insight/insight-service.js";
import { createKnowledgeMatchDao } from "./insight/knowledge-match-dao.js";
import { createUnansweredQuestionDao } from "./insight/unanswered-question-dao.js";
import { createJobApi } from "./job/job-api.js";
import { createJobDao } from "./job/job-dao.js";
import { createJobService } from "./job/job-service.js";
import type { JobClock } from "./job/job-types.js";
import { createBusinessInfoDao } from "./knowledge/business-info-dao.js";
import { createKnowledgeApi } from "./knowledge/knowledge-api.js";
import { createKnowledgeDao } from "./knowledge/knowledge-dao.js";
import { createKnowledgeService } from "./knowledge/knowledge-service.js";
import { createPassageDao } from "./knowledge/passage-dao.js";
import { createRetrievalService } from "./knowledge/retrieval-service.js";
import { createSourceDao } from "./knowledge/source-dao.js";
import type { Crawler } from "./knowledge/source-job-service.js";
import { createSourceService } from "./knowledge/source-service.js";
import { createLeadApi } from "./lead/lead-api.js";
import { createLeadDao } from "./lead/lead-dao.js";
import { createLeadDeliveryService } from "./lead/lead-delivery-service.js";
import { createLeadNotificationService } from "./lead/lead-notification-service.js";
import { createLeadService } from "./lead/lead-service.js";
import { createLeadSettingsDao } from "./lead/lead-settings-dao.js";
import { createLeadSettingsService } from "./lead/lead-settings-service.js";
import type { LeadNotifier } from "./lead/lead-types.js";
import { createSetupApi } from "./setup/setup-api.js";
import { createSetupDao } from "./setup/setup-dao.js";
import { createSetupService } from "./setup/setup-service.js";
import { WIDGET_PREVIEW_PATH } from "./site/preview-page.js";
import { createSettingsDao } from "./site/settings-dao.js";
import { createSiteApi } from "./site/site-api.js";
import { createSiteService } from "./site/site-service.js";

export interface AppDependencies {
  config: AppConfig;
  db: Database;
  llm: LlmClient;
  /** Posts leads to the webhook. Tests replace it. */
  notify?: LeadNotifier;
  /** When background work runs, and is tried again. Tests replace it. */
  jobClock?: JobClock;
  /** The time by which days are counted, backups are named and attempts to send a lead are noted. Tests replace it. */
  now?: () => Date;
  /** Milliseconds from any start, by which answers are timed. Never set back or forward. Tests replace it. */
  monotonicNow?: () => number;
  /** Reads the pages of websites. Tests replace it. */
  crawler?: Crawler;
  requestLogging?: boolean;
}

export type AppServices = ReturnType<typeof createServices>;

/** Creates every DAO and service. The only place that creates DAOs. */
export function createServices({
  config,
  db,
  llm: llmClient,
  notify = (url, payload) =>
    deliverWebhook(url, payload, { allowPrivateNetwork: config.leadCapture.webhookAllowPrivateNetwork }),
  jobClock,
  now,
  monotonicNow,
  crawler = createThreadedCrawler({ ...config.crawl, userAgent: crawlerUserAgent() }),
}: AppDependencies) {
  const trace = new AgentTraceLogger({
    enabled: config.trace.enabled,
    includeRaw: config.trace.raw,
    logPath: config.trace.path,
  });
  const dailyCountService = createDailyCountService({ dailyCountDao: createDailyCountDao(db), now });
  const llm = reportModelFailures(llmClient, (kind) => {
    dailyCountService.count("model_failure");
    dailyCountService.count(`model_failure_${kind}`);
  });
  const jobService = createJobService({ jobDao: createJobDao(db), clock: jobClock });
  const adminAuthService = createAdminAuthService({ adminAuthDao: createAdminAuthDao(db), config });
  const knowledgeDao = createKnowledgeDao(db);
  const passageDao = createPassageDao(db);
  const sourceDao = createSourceDao(db);
  const retrievalService = createRetrievalService({
    knowledgeDao,
    passageDao,
    sourceDao,
    jobService,
    llm,
    minSimilarity: config.search.minSimilarity,
  });
  const knowledgeService = createKnowledgeService({
    businessInfoDao: createBusinessInfoDao(db),
    knowledgeDao,
    sourceDao,
    passageDao,
    retrievalService,
  });
  const sourceService = createSourceService({ sourceDao, passageDao, retrievalService, jobService, crawler });
  const siteService = createSiteService({ settingsDao: createSettingsDao(db), knowledgeService, config });
  const conversationService = createConversationService({
    conversationDao: createConversationDao(db),
    siteService,
    dailyCountService,
  });
  const leadDao = createLeadDao(db);
  const leadSettingsService = createLeadSettingsService({
    leadSettingsDao: createLeadSettingsDao(db),
    allowPrivateNetwork: config.leadCapture.webhookAllowPrivateNetwork,
  });
  const leadNotificationService = createLeadNotificationService({
    notify,
    leadSettingsService,
    publicBaseUrl: config.publicBaseUrl,
  });
  const leadDeliveryService = createLeadDeliveryService({
    leadDao,
    leadNotificationService,
    leadSettingsService,
    jobService,
    now,
  });
  const leadService = createLeadService({
    leadDao,
    siteService,
    conversationService,
    leadNotificationService,
    leadSettingsService,
    leadDeliveryService,
    dailyCountService,
    now,
  });
  const assistantSettingsService = createAssistantSettingsService({
    assistantSettingsDao: createAssistantSettingsDao(db),
    dailyCountService,
  });
  const insightService = createInsightService({
    answerTimeDao: createAnswerTimeDao(db),
    knowledgeMatchDao: createKnowledgeMatchDao(db),
    unansweredQuestionDao: createUnansweredQuestionDao(db),
    dailyCountService,
    now,
  });
  const chatService = createChatService({
    llm,
    siteService,
    knowledgeService,
    conversationService,
    dailyCountService,
    insightService,
    assistantSettingsService,
    config,
    trace,
    monotonicNow,
  });
  const backupService = createBackupService({ backupDao: createBackupDao(db), dataDir: config.dataDir, now });
  const setupService = createSetupService({
    setupDao: createSetupDao(db),
    adminAuthService,
    knowledgeService,
    siteService,
    leadService,
    leadSettingsService,
    dailyCountService,
    config,
  });
  return {
    jobService,
    adminAuthService,
    knowledgeService,
    retrievalService,
    sourceService,
    siteService,
    conversationService,
    leadSettingsService,
    leadService,
    assistantSettingsService,
    insightService,
    chatService,
    backupService,
    setupService,
  };
}

/** Pass `services` when the caller also uses them, so that both share one set. */
export function createApp(dependencies: AppDependencies, services = createServices(dependencies)): OpenAPIHono {
  const { config, requestLogging } = dependencies;
  const { rateLimit, chatRateLimit, adminRateLimit, adminLoginRateLimit } = config;
  const { jobService, adminAuthService, knowledgeService, sourceService, siteService } = services;
  const { conversationService, leadSettingsService, leadService } = services;
  const { assistantSettingsService, insightService, chatService, backupService, setupService } = services;
  adminAuthService.ensureAccount();
  knowledgeService.ensureDemoContent();
  leadSettingsService.adoptOldWebhookUrl(config.oldSettings.webhookUrl);
  assistantSettingsService.adoptOldSettings(config.oldSettings);
  leadService.removeOldReasons();
  // Read once now, so that a stored value that cannot be used is logged at startup.
  siteService.getWidgetSettings();
  leadSettingsService.getWebhookUrl();
  assistantSettingsService.get();
  backupService.removeLeftovers();

  const app = createApiRouter();
  registerErrorHandler(app);
  if (requestLogging) app.use("*", createRequestLoggingMiddleware());
  // The ID is a hash of the visitor's words, so whoever has the log could check a guess.
  app.use("/api/admin/unanswered-questions/:id", createPatternLoggingMiddleware());
  app.use(
    "*",
    createSecurityHeadersMiddleware({
      enabled: config.securityHeadersEnabled,
      sameOriginFramePaths: [WIDGET_PREVIEW_PATH],
    }),
  );

  // The endpoints the widget calls from other sites.
  const publicCors = createPublicCorsMiddleware(config.allowedOrigins);
  const limitedPublicPaths = ["/api/widget-config", "/api/conversation/restore", "/api/lead", "/api/chat"];
  for (const path of ["/api/widget.js", ...limitedPublicPaths]) app.use(path, publicCors);
  // After CORS, so that the widget can read the refusal, and before the chat limit, which reads the body.
  app.use("/api/*", createBodyLimitMiddleware());
  for (const path of limitedPublicPaths) app.use(path, createRateLimitMiddleware(rateLimit));
  const chatRateLimitKey = createChatRateLimitKeyResolver(chatRateLimit.trustProxy);
  app.use("/api/chat", createRateLimitMiddleware(chatRateLimit, chatRateLimitKey));

  app.use("/api/admin/*", createSameOriginMiddleware(config.publicBaseUrl));
  const { trustProxy } = adminRateLimit;
  const adminRateLimitKey = createAdminRateLimitKeyResolver({ adminAuthService, trustProxy });
  app.use("/api/admin/*", createRateLimitMiddleware(adminRateLimit, adminRateLimitKey));
  const adminLoginRateLimitKey = createAdminLoginRateLimitKeyResolver(adminLoginRateLimit.trustProxy);
  // Only POST: GET requests are not login attempts, and some cross-site ones pass the origin check.
  app.post(ADMIN_LOGIN_PATH, createRateLimitMiddleware(adminLoginRateLimit, adminLoginRateLimitKey));

  // First, because it guards the admin routes of the APIs mounted after it.
  app.route("/", createAdminAuthApi({ adminAuthService, config }));
  app.route("/", createSiteApi({ siteService, config }));
  app.route("/", createKnowledgeApi({ knowledgeService, sourceService }));
  app.route("/", createConversationApi({ conversationService }));
  app.route("/", createLeadApi({ leadService }));
  app.route("/", createAssistantSettingsApi({ assistantSettingsService }));
  app.route("/", createChatApi({ chatService }));
  app.route("/", createInsightApi({ insightService }));
  app.route("/", createJobApi({ jobService }));
  app.route("/", createBackupApi({ backupService }));
  app.route("/", createSetupApi({ setupService }));
  return app;
}
