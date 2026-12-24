import { http, HttpResponse } from "msw/http";
import { setupServer, type SetupServer } from "msw/node";
import type { BusinessInfo, ContentSource, ConversationMessage, Lead, QaPair, WidgetSettings } from "../src/lib/api.js";
import {
  InvalidInput,
  parseBusinessInfo,
  parseContentSource,
  parseLeadStatus,
  parseLogin,
  parseQaPair,
  parseTextSource,
  parseWidgetSettings,
} from "./request-input.js";

/** What the fake server stores. Tests may change it at any time. */
export type FakeState = {
  authenticated: boolean;
  password: string;
  leads: Lead[];
  knowledge: QaPair[];
  businessInfo: BusinessInfo;
  sources: ContentSource[];
  searchByMeaning: boolean;
  demoLeftOut: boolean;
  /** Messages by conversation id, oldest first. */
  messages: Record<string, ConversationMessage[]>;
  embedCode: string;
  widgetSettings: WidgetSettings;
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
    knowledge: [],
    businessInfo: makeBusinessInfo(),
    sources: [],
    searchByMeaning: true,
    demoLeftOut: false,
    messages: {},
    embedCode: `<script\n  src="https://janua.example/widget.js"\n  data-token="site-token-1"\n  defer\n></script>`,
    widgetSettings: makeWidgetSettings(),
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
    route("GET", "/api/admin/business-info", () => HttpResponse.json({ businessInfo: state.businessInfo })),
    route("PUT", "/api/admin/business-info", ({ body }) => {
      state.businessInfo = parseBusinessInfo(body);
      return HttpResponse.json({ businessInfo: state.businessInfo });
    }),
    route("GET", "/api/admin/leads", ({ query }) =>
      pageResponse(
        [...state.leads].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        query,
      ),
    ),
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
