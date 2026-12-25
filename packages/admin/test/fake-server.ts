import { http, HttpResponse } from "msw/http";
import { setupServer, type SetupServer } from "msw/node";
import type {
  AssistantSettings,
  AssistantSettingsAnswer,
  BusinessInfo,
  ContentSource,
  ConversationMessage,
  Insights,
  JobQueue,
  Lead,
  LeadDelivery,
  LeadNotifications,
  ModelStatus,
  QaPair,
  SetupStatus,
  UnansweredQuestion,
  WidgetSettings,
} from "../src/lib/api.js";
import {
  InvalidInput,
  parseAssistantSettings,
  parseBusinessInfo,
  parseContentSource,
  parseLeadQuery,
  parseLeadStatus,
  parseLogin,
  parsePeriod,
  parseQaPair,
  parseSetupStatus,
  parseTextSource,
  parseWebhookUrl,
  parseWidgetSettings,
} from "./request-input.js";

/** What the fake server stores. Tests may change it at any time. */
export type FakeState = {
  authenticated: boolean;
  password: string;
  leads: Lead[];
  /** Where leads are sent. */
  notificationKind: LeadNotifications["kind"];
  /** What the server shows of the address. */
  webhookHint: string | null;
  /** Why the receiver of the leads cannot be reached. Without it, every delivery succeeds. */
  deliveryError: string | undefined;
  knowledge: QaPair[];
  businessInfo: BusinessInfo;
  sources: ContentSource[];
  searchByMeaning: boolean;
  demoLeftOut: boolean;
  /** Messages by conversation id, oldest first. */
  messages: Record<string, ConversationMessage[]>;
  embedCode: string;
  widgetSettings: WidgetSettings;
  assistantSettings: AssistantSettings;
  answersToday: number;
  setupStatus: SetupStatus;
  /** The same for every period, unless a test changes it. */
  insights: Insights;
  /** In the order of the API: those asked most first. */
  unansweredQuestions: UnansweredQuestion[];
  /** The same for every period, unless a test changes it. */
  modelStatus: ModelStatus;
  /** What the queue says of each kind of background work. */
  jobKinds: JobQueue["kinds"];
  /** By the ID of the lead. Without an entry, neither is known, as for a lead from an early version. */
  deliveryAttempts: Record<string, { attempts: number; lastAttemptAt: string }>;
  version: string;
  /** Whether the server is a published image. If not, it was built from source. */
  isRelease: boolean;
};

export type RecordedRequest = {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
};

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Failure = { method: Method; path: string; status: number; code: string; message: string };

type RouteInput = { id: string; query: Record<string, string>; body: unknown };

/** The one msw server of a test file. `setup.ts` starts it, and resets it after each test. */
export const server: SetupServer = setupServer();

/**
 * Answers every `/api/admin/*` route from memory, in the shapes of `packages/api/openapi.json`.
 * It trims and refuses input as the API does.
 */
export function createFakeServer(seed: Partial<FakeState> = {}): {
  server: SetupServer;
  state: FakeState;
  requests: RecordedRequest[];
  /** Makes the next request with this method and path fail, once. */
  failNext: (method: Method, path: string, status: number, code: string, message: string) => void;
} {
  const state: FakeState = {
    authenticated: true,
    password: "correct-password",
    leads: [],
    notificationKind: "none",
    webhookHint: null,
    deliveryError: undefined,
    knowledge: [],
    businessInfo: makeBusinessInfo(),
    sources: [],
    searchByMeaning: true,
    demoLeftOut: false,
    messages: {},
    embedCode: `<script\n  src="https://janua.example/widget.js"\n  data-token="site-token-1"\n  defer\n></script>`,
    widgetSettings: makeWidgetSettings(),
    assistantSettings: makeAssistantSettings(),
    answersToday: 0,
    setupStatus: makeSetupStatus(),
    insights: makeInsights(),
    unansweredQuestions: [],
    modelStatus: makeModelStatus(),
    jobKinds: (["lead_delivery", "source_read", "embedding"] as const).map((kind) => makeJobKind({ kind })),
    deliveryAttempts: {},
    version: "0.2.0",
    isRelease: true,
    ...seed,
  };
  const requests: RecordedRequest[] = [];
  const failures: Failure[] = [];
  let nextFaqNumber = 1;
  let nextSourceNumber = 1;

  function route(
    method: Method,
    path: string,
    respond: (input: RouteInput) => Response,
    { isPublic = false }: { isPublic?: boolean } = {},
  ) {
    const register = { GET: http.get, POST: http.post, PUT: http.put, PATCH: http.patch, DELETE: http.delete }[method];
    return register(path, async ({ request, params }) => {
      const url = new URL(request.url);
      const query = Object.fromEntries(url.searchParams);
      const text = await request.text();
      const body: unknown = text ? JSON.parse(text) : undefined;
      requests.push({ method, path: url.pathname, query, body });

      const failureIndex = failures.findIndex((item) => item.method === method && item.path === url.pathname);
      const [failure] = failureIndex >= 0 ? failures.splice(failureIndex, 1) : [];
      if (failure) return errorResponse(failure.status, failure.code, failure.message);
      if (!isPublic && !state.authenticated) return errorResponse(401, "AUTH_INVALID", "Admin login required");
      try {
        return respond({ id: String(params.id ?? ""), query, body });
      } catch (error) {
        if (error instanceof InvalidInput) return errorResponse(400, "REQUEST_INVALID", error.message);
        throw error;
      }
    });
  }

  server.use(
    route(
      "POST",
      "/api/admin/login",
      ({ body }) => {
        if (parseLogin(body).password !== state.password) {
          return errorResponse(401, "AUTH_INVALID", "Invalid admin password");
        }
        state.authenticated = true;
        return HttpResponse.json({ authenticated: true, expiresAt: "2099-01-01T00:00:00.000Z" });
      },
      { isPublic: true },
    ),
    route(
      "POST",
      "/api/admin/logout",
      () => {
        state.authenticated = false;
        return HttpResponse.json({ success: true });
      },
      { isPublic: true },
    ),
    route("GET", "/api/admin/session", () => HttpResponse.json({ authenticated: true })),
    route("GET", "/api/admin/settings", () =>
      HttpResponse.json({
        settings: {
          businessInfo: state.businessInfo,
          site: siteSettings(state),
          runtime: {
            version: state.version,
            isRelease: state.isRelease,
            nodeEnv: "production",
            publicBaseUrl: "https://janua.example",
            databaseConfigured: true,
            rateLimitEnabled: true,
            trustProxy: false,
            securityHeadersEnabled: true,
            conversationCleanupEnabled: true,
          },
          secrets: {},
        },
      }),
    ),
    route("GET", "/api/admin/site", () => HttpResponse.json({ site: siteSettings(state) })),
    route("GET", "/api/admin/widget-settings", () => HttpResponse.json(widgetSettingsAnswer(state))),
    route("PUT", "/api/admin/widget-settings", ({ body }) => {
      state.widgetSettings = parseWidgetSettings(body);
      return HttpResponse.json(widgetSettingsAnswer(state));
    }),
    route("GET", "/api/admin/assistant-settings", () => HttpResponse.json(assistantSettingsAnswer(state))),
    route("PUT", "/api/admin/assistant-settings", ({ body }) => {
      state.assistantSettings = parseAssistantSettings(body);
      return HttpResponse.json(assistantSettingsAnswer(state));
    }),
    route("GET", "/api/admin/setup-status", () => HttpResponse.json(state.setupStatus)),
    route("PUT", "/api/admin/setup-status", ({ body }) => {
      state.setupStatus = { ...state.setupStatus, ...parseSetupStatus(body) };
      return HttpResponse.json(state.setupStatus);
    }),
    route("GET", "/api/admin/business-info", () => HttpResponse.json({ businessInfo: state.businessInfo })),
    route("PUT", "/api/admin/business-info", ({ body }) => {
      state.businessInfo = parseBusinessInfo(body);
      return HttpResponse.json({ businessInfo: state.businessInfo });
    }),
    route("GET", "/api/admin/insights", ({ query }) => {
      parsePeriod(query);
      return HttpResponse.json(state.insights);
    }),
    route("GET", "/api/admin/unanswered-questions", ({ query }) => pageResponse(state.unansweredQuestions, query)),
    route("DELETE", "/api/admin/unanswered-questions/:id", ({ id }) => {
      if (!state.unansweredQuestions.some((item) => item.id === id)) {
        return errorResponse(404, "NOT_FOUND", "Question not found");
      }
      state.unansweredQuestions = state.unansweredQuestions.filter((item) => item.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
    route("GET", "/api/admin/model-status", ({ query }) => {
      parsePeriod(query);
      return HttpResponse.json(state.modelStatus);
    }),
    route("GET", "/api/admin/jobs", () => HttpResponse.json({ kinds: state.jobKinds })),
    route("GET", "/api/admin/leads/failed-deliveries", ({ query }) => {
      const failed = state.leads.filter((lead) => lead.notificationStatus === "failed");
      return pageResponse(
        failed.map(({ id, name, lastNotifyError, createdAt }) => {
          const { attempts, lastAttemptAt } = state.deliveryAttempts[id] ?? { attempts: null, lastAttemptAt: null };
          return {
            leadId: id,
            name,
            createdAt,
            error: lastNotifyError ?? "The reason is not known",
            attempts,
            lastAttemptAt,
          };
        }),
        query,
      );
    }),
    route("GET", "/api/admin/leads", ({ query }) => pageResponse(findLeads(state.leads, query), query)),
    route("GET", "/api/admin/leads/counts", () => {
      const countOf = (status: Lead["status"]) => state.leads.filter((lead) => lead.status === status).length;
      return HttpResponse.json({
        new: countOf("new"),
        contacted: countOf("contacted"),
        notInterested: countOf("not_interested"),
      });
    }),
    route("DELETE", "/api/admin/leads/:id", ({ id }) => {
      if (!state.leads.some((item) => item.id === id)) return errorResponse(404, "NOT_FOUND", "Lead not found");
      state.leads = state.leads.filter((item) => item.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
    route("POST", "/api/admin/leads/:id/notify", ({ id }) => {
      const lead = state.leads.find((item) => item.id === id);
      if (!lead) return errorResponse(404, "NOT_FOUND", "Lead not found");
      const { status, error } = deliver();
      if (status === "not_configured") return errorResponse(409, "CONFLICT", "Lead notifications are not set up");
      const updated: Lead = { ...lead, notificationStatus: status, lastNotifyError: error };
      state.leads = state.leads.map((item) => (item.id === id ? updated : item));
      const tried = state.deliveryAttempts[id];
      if (tried) {
        const attempt = { attempts: tried.attempts + 1, lastAttemptAt: new Date().toISOString() };
        state.deliveryAttempts = { ...state.deliveryAttempts, [id]: attempt };
      }
      return HttpResponse.json({ lead: updated });
    }),
    route("GET", "/api/admin/lead-notifications", () => HttpResponse.json(leadNotificationsAnswer(state))),
    route("PUT", "/api/admin/lead-notifications", ({ body }) => {
      const url = parseWebhookUrl(body);
      state.notificationKind = webhookKind(url);
      state.webhookHint = url ? new URL(url).hostname : null;
      return HttpResponse.json(leadNotificationsAnswer(state));
    }),
    route("POST", "/api/admin/lead-notifications/test", () => HttpResponse.json(deliver())),
    route("PATCH", "/api/admin/leads/:id/status", ({ id, body }) => {
      const { status } = parseLeadStatus(body);
      const lead = state.leads.find((item) => item.id === id);
      if (!lead) return errorResponse(404, "NOT_FOUND", "Lead not found");
      const updated = { ...lead, status };
      state.leads = state.leads.map((item) => (item.id === id ? updated : item));
      return HttpResponse.json({ lead: updated });
    }),
    route("GET", "/api/admin/conversations/:id/messages", ({ id, query }) =>
      pageResponse(state.messages[id] ?? [], query),
    ),
    route("GET", "/api/admin/knowledge", ({ query }) =>
      pageResponse(
        [...state.knowledge].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        query,
      ),
    ),
    route("POST", "/api/admin/knowledge", ({ body }) => {
      const now = new Date().toISOString();
      const qaPair = { ...parseQaPair(body), id: `qa_created_${nextFaqNumber++}`, createdAt: now, updatedAt: now };
      state.knowledge = [...state.knowledge, qaPair];
      return HttpResponse.json({ qaPair }, { status: 201 });
    }),
    route("PUT", "/api/admin/knowledge/:id", ({ id, body }) => {
      const input = parseQaPair(body);
      const pair = state.knowledge.find((item) => item.id === id);
      if (!pair) return errorResponse(404, "NOT_FOUND", "FAQ not found");
      const qaPair = { ...pair, ...input, updatedAt: new Date().toISOString() };
      state.knowledge = state.knowledge.map((item) => (item.id === id ? qaPair : item));
      return HttpResponse.json({ qaPair });
    }),
    route("DELETE", "/api/admin/knowledge/:id", ({ id }) => {
      if (!state.knowledge.some((item) => item.id === id)) return errorResponse(404, "NOT_FOUND", "FAQ not found");
      state.knowledge = state.knowledge.filter((item) => item.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
    route("GET", "/api/admin/knowledge-sources", () =>
      HttpResponse.json({
        // The list leaves out the texts.
        sources: [...state.sources]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map((source) => ({ ...source, text: undefined })),
        searchByMeaning: state.searchByMeaning,
        demoLeftOut: state.demoLeftOut,
      }),
    ),
    route("GET", "/api/admin/knowledge-sources/:id", ({ id }) => {
      const source = state.sources.find((item) => item.id === id);
      return source ? HttpResponse.json({ source }) : errorResponse(404, "NOT_FOUND", "Source not found");
    }),
    route("POST", "/api/admin/knowledge-sources", ({ body }) => {
      const input = parseContentSource(body);
      if (input.type === "website") {
        const url = new URL(input.url);
        if (url.username || url.password) {
          return errorResponse(
            400,
            "REQUEST_INVALID",
            "url: The address must start with http:// or https://, without a username or password",
          );
        }
        if (state.sources.some((item) => item.url && websiteKey(item.url) === websiteKey(input.url))) {
          return errorResponse(400, "REQUEST_INVALID", "This website is already a source");
        }
      }
      const now = new Date().toISOString();
      const source = makeSource({
        ...(input.type === "website"
          ? { type: "website", name: new URL(input.url).host, url: input.url, status: "waiting", passageCount: 0 }
          : { type: "text", name: input.name, text: input.text }),
        id: `source_created_${nextSourceNumber++}`,
        createdAt: now,
        updatedAt: now,
      });
      state.sources = [...state.sources, source];
      return HttpResponse.json({ source }, { status: 201 });
    }),
    route("PUT", "/api/admin/knowledge-sources/:id", ({ id, body }) => {
      const input = parseTextSource(body);
      const found = state.sources.find((item) => item.id === id);
      if (!found) return errorResponse(404, "NOT_FOUND", "Source not found");
      if (found.type !== "text") return errorResponse(400, "REQUEST_INVALID", "Only a text source can be edited");
      return HttpResponse.json({ source: changeSource(id, { ...input, updatedAt: new Date().toISOString() }) });
    }),
    route("POST", "/api/admin/knowledge-sources/:id/recrawl", ({ id }) => {
      const found = state.sources.find((item) => item.id === id);
      if (!found) return errorResponse(404, "NOT_FOUND", "Source not found");
      if (found.type !== "website") return errorResponse(400, "REQUEST_INVALID", "Only a website can be read again");
      // One that is already waiting or being read stays as it is.
      if (found.status === "waiting" || found.status === "reading") return HttpResponse.json({ source: found });
      const changes = { status: "waiting" as const, error: undefined, pagesFound: 0, pagesRead: 0 };
      return HttpResponse.json({ source: changeSource(id, changes) });
    }),
    route("DELETE", "/api/admin/knowledge-sources/:id", ({ id }) => {
      if (!state.sources.some((item) => item.id === id)) return errorResponse(404, "NOT_FOUND", "Source not found");
      state.sources = state.sources.filter((item) => item.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  function deliver(): LeadDelivery {
    if (state.notificationKind === "none") return { status: "not_configured" };
    return state.deliveryError ? { status: "failed", error: state.deliveryError } : { status: "sent" };
  }

  function changeSource(id: string, changes: Partial<ContentSource>): ContentSource | undefined {
    state.sources = state.sources.map((item) => (item.id === id ? { ...item, ...changes } : item));
    return state.sources.find((item) => item.id === id);
  }

  return {
    server,
    state,
    requests,
    failNext: (method, path, status, code, message) => void failures.push({ method, path, status, code, message }),
  };
}

function leadNotificationsAnswer({ notificationKind: kind, webhookHint }: FakeState): LeadNotifications {
  return { kind, hasWebhook: kind !== "none", webhookHint };
}

/** By the host, as in the API. */
function webhookKind(url: string): LeadNotifications["kind"] {
  if (!url) return "none";
  const { hostname, pathname } = new URL(url);
  if (hostname === "hooks.slack.com") return "slack";
  return hostname === "discord.com" && pathname.startsWith("/api/webhooks/") ? "discord" : "webhook";
}

export function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "lead_1",
    conversationId: "conversation_1",
    name: "Ada Park",
    phone: "+1-555-0101",
    email: "ada@example.com",
    message: "Please call me about a booking.",
    source: "janua-widget",
    status: "new",
    notificationStatus: "not_configured",
    createdAt: "2026-01-02T09:00:00.000Z",
    ...overrides,
  };
}

export function makeMessage(overrides: Partial<ConversationMessage> = {}): ConversationMessage {
  return { role: "user", content: "Can someone call me?", createdAt: "2026-01-02T09:00:00.000Z", ...overrides };
}

export function makeQaPair(overrides: Partial<QaPair> = {}): QaPair {
  return {
    id: "qa_1",
    question: "Do you take walk-ins?",
    answer: "Yes, on weekdays before noon.",
    tags: [],
    createdAt: "2026-01-01T09:00:00.000Z",
    updatedAt: "2026-01-01T09:00:00.000Z",
    ...overrides,
  };
}

/** The 30 days up to December 25, 2026, on an installation where nothing was ever counted. */
export function makeInsights(overrides: Partial<Insights> = {}): Insights {
  const from = Date.UTC(2026, 10, 26);
  return {
    from: "2026-11-26",
    to: "2026-12-25",
    countedSince: null,
    totals: { conversations: 0, newLeads: 0, leadFormsShown: 0 },
    days: Array.from({ length: 30 }, (_, index) => ({
      day: new Date(from + index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      conversations: null,
      newLeads: null,
    })),
    matchedSince: null,
    topMatches: [],
    ...overrides,
  };
}

export function makeUnansweredQuestion(overrides: Partial<UnansweredQuestion> = {}): UnansweredQuestion {
  return {
    ...{
      id: "question_1",
      question: "Do you ship to Canada?",
      count: 3,
      lastAskedOn: "2026-12-25",
      isTurnedAway: false,
    },
    ...overrides,
  };
}

/** The 30 days up to December 25, 2026, on an installation where nothing was ever counted. */
export function makeModelStatus(overrides: Partial<ModelStatus> = {}): ModelStatus {
  const { from, to, days } = makeInsights();
  return {
    from,
    to,
    countedSince: null,
    timedSince: null,
    failures: { total: 0, timeout: 0, refused: 0, unreachable: 0, other: 0, unknown: 0 },
    firstToken: null,
    complete: null,
    days: days.map(({ day }) => ({ day, failures: null, averageCompleteMs: null })),
    ...overrides,
  };
}

/** A kind of background work of which nothing is owed. */
export function makeJobKind(overrides: Partial<JobQueue["kinds"][number]> = {}): JobQueue["kinds"][number] {
  return { kind: "lead_delivery", isRunning: false, waiting: 0, retrying: 0, oldestWaitMs: null, ...overrides };
}

/** Filters, searches and sorts as the API does. */
function findLeads(leads: Lead[], query: Record<string, string>): Lead[] {
  const { status, q, sort, order } = parseLeadQuery(query);
  const text = q?.toLowerCase();
  const sortKey = (lead: Lead) =>
    sort === "name" ? lead.name.toLowerCase() : sort === "status" ? lead.status : lead.createdAt;
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return leads
    .filter((lead) => !status || lead.status === status)
    .filter(
      ({ name, email, phone, company }) =>
        !text || [name, email, phone, company].some((value) => value?.toLowerCase().includes(text)),
    )
    .sort(
      (a, b) =>
        compare(sortKey(a), sortKey(b)) * (order === "asc" ? 1 : -1) ||
        compare(b.createdAt, a.createdAt) ||
        compare(a.id, b.id),
    );
}

/** What makes two addresses the same website for the API: all but a slash at the end of the path. */
function websiteKey(address: string): string {
  const { origin, pathname, search } = new URL(address);
  return `${origin}${pathname.replace(/\/$/, "")}${search}`;
}

/** A text source that is ready. Give a website its `type`, `url` and page counts. */
export function makeSource(overrides: Partial<ContentSource> = {}): ContentSource {
  return {
    id: "source_1",
    type: "text",
    name: "Price list",
    text: "A cleaning costs 90 dollars.",
    status: "ready",
    warnings: [],
    pagesFound: 0,
    pagesRead: 0,
    passageCount: 1,
    createdAt: "2026-01-01T09:00:00.000Z",
    updatedAt: "2026-01-01T09:00:00.000Z",
    ...overrides,
  };
}

export function makeBusinessInfo(overrides: Partial<BusinessInfo> = {}): BusinessInfo {
  return {
    businessName: "Harbor Dental",
    phone: "+1-555-0177",
    email: "front-desk@harbor.example",
    address: "9 Pier Road",
    storeHours: "Mon-Fri 8am-5pm",
    services: "Checkups, cleaning and emergency dental care.",
    customFields: {},
    ...overrides,
  };
}

/** The API's defaults. */
export function makeWidgetSettings(overrides: Partial<WidgetSettings> = {}): WidgetSettings {
  return {
    color: "#232B3B",
    position: "bottom-right",
    darkMode: "auto",
    greeting: "Hi! How can I help today?",
    suggestedQuestions: [],
    leadForm: {
      email: { enabled: true, required: false },
      phone: { enabled: true, required: false },
      company: { enabled: false, required: false },
    },
    showBranding: true,
    showSources: true,
    ...overrides,
  };
}

/** Also what the fake server returns as the defaults. The texts are shorter than those of the API. */
export function makeAssistantSettings(overrides: Partial<AssistantSettings> = {}): AssistantSettings {
  return {
    prompts: {
      system: "You are the front desk of {{business_name}}.",
      knowledgeInjection: "Use only this: {{knowledge_context}}",
      antiHallucination: "Do not invent prices.",
      leadCapture: "Ask for contact details when {{business_name}} has to follow up.",
      handoff: "Say that a person will reply.",
    },
    triggerWords: ["get a quote", "book"],
    dailyAnswerLimit: 500,
    ...overrides,
  };
}

/** An installation where every step is done, so that the pages show no first steps. */
export function makeSetupStatus(overrides: Partial<SetupStatus> = {}): SetupStatus {
  return {
    isDismissed: false,
    usesDefaultCredentials: false,
    hasOwnBusinessInfo: true,
    hasOwnKnowledge: true,
    hasLead: true,
    widgetOrigin: "https://harbor.example",
    allowedOrigins: ["https://harbor.example"],
    hasNotifications: true,
    ...overrides,
  };
}

function assistantSettingsAnswer({ assistantSettings, answersToday }: FakeState): AssistantSettingsAnswer {
  return { settings: assistantSettings, defaults: makeAssistantSettings(), answersToday };
}

/** The title follows `widgetSiteName` in `packages/api/src/site/site-service.ts`: neutral for a blank or demo name. */
function widgetSettingsAnswer(state: FakeState) {
  const name = state.businessInfo.businessName.trim();
  return { settings: state.widgetSettings, siteName: !name || name === "Janua Spa" ? "Chat with us" : name };
}

function siteSettings(state: FakeState) {
  return {
    baseUrl: "https://janua.example",
    widgetScriptUrl: "https://janua.example/widget.js",
    embedCode: state.embedCode,
  };
}

function pageResponse<T>(all: T[], query: Record<string, string>): Response {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  const start = (page - 1) * limit;
  return Response.json({
    items: all.slice(start, start + limit),
    pagination: { page, limit, total: all.length },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
