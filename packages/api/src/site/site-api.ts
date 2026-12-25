import { extname } from "node:path";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { z } from "zod";
import type { AppConfig } from "../common/config/config-types.js";
import { NotFoundError } from "../common/error/app-error.js";
import { ADMIN_SECURITY, errorResponses, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { resolveCorsOrigin } from "../common/http/cors.js";
import { renderDemoPage } from "./demo-page.js";
import { renderPreviewPage, WIDGET_PREVIEW_PATH } from "./preview-page.js";
import type { SiteService } from "./site-service.js";
import {
  adminSettingsSchema,
  adminWidgetSettingsSchema,
  publicWidgetConfigSchema,
  siteSettingsSchema,
  widgetSettingsSchema,
} from "./site-types.js";
import { readAdminFile, readEntryFile } from "./static-asset-util.js";

const getWidgetConfigRoute = createRoute({
  method: "get",
  path: "/api/widget-config",
  operationId: "getWidgetConfig",
  tags: ["Site"],
  summary: "Get the widget's look and lead form",
  request: { query: z.object({ siteToken: z.string().min(1) }) },
  responses: {
    200: jsonResponse("The widget configuration.", publicWidgetConfigSchema),
    ...errorResponses(400, 401),
  },
});

const getAdminSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/settings",
  operationId: "getAdminSettings",
  tags: ["Site"],
  summary: "Get the business info, site and server settings",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("The settings.", z.object({ settings: adminSettingsSchema })),
    ...errorResponses(401, 403),
  },
});

const getSiteSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/site",
  operationId: "getSiteSettings",
  tags: ["Site"],
  summary: "Get what is needed to install the widget",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("The site settings.", z.object({ site: siteSettingsSchema })),
    ...errorResponses(401, 403),
  },
});

const getWidgetSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/widget-settings",
  operationId: "getWidgetSettings",
  tags: ["Site"],
  summary: "Get the widget settings",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("The widget settings and title.", adminWidgetSettingsSchema),
    ...errorResponses(401, 403),
  },
});

const saveWidgetSettingsRoute = createRoute({
  method: "put",
  path: "/api/admin/widget-settings",
  operationId: "saveWidgetSettings",
  tags: ["Site"],
  summary: "Replace the widget settings",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(widgetSettingsSchema) },
  responses: {
    200: jsonResponse("The saved widget settings, and the title.", adminWidgetSettingsSchema),
    ...errorResponses(400, 401, 403, 413),
  },
});

export function createSiteApi({ siteService, config }: { siteService: SiteService; config: AppConfig }): OpenAPIHono {
  const api = createApiRouter();
  const { staticDirs } = config;
  const publicOrigin = config.publicBaseUrl ? new URL(config.publicBaseUrl).origin : undefined;
  const allowedOrigin = resolveCorsOrigin(config.allowedOrigins);

  /**
   * Whether a request with this `Origin` header shows that the widget works on a website: an allowed one, or the browser
   * throws the answer away, and not Janua itself, whose demo page has the widget too. Behind a proxy, the address in the
   * request is not the public one.
   */
  function isWebsite(origin: string, requestUrl: string): boolean {
    if (!/^https?:/.test(origin) || !URL.canParse(origin) || new URL(origin).origin !== origin) return false;
    if (origin === new URL(requestUrl).origin || origin === publicOrigin) return false;
    return allowedOrigin(origin) === origin;
  }

  const adminPage = (c: Context) => {
    c.header("Cache-Control", "no-store");
    return c.html(readEntryFile("admin", "index.html", staticDirs.admin));
  };
  const adminFileOrPage = (c: Context) => {
    // Not c.req.path, which is already partly decoded.
    const { pathname } = new URL(c.req.url);
    const file = readAdminFile(pathname.slice("/admin/".length), staticDirs.admin);
    if (file) {
      c.header("Content-Type", file.contentType);
      c.header("Cache-Control", file.isHashed ? "public, max-age=31536000, immutable" : "no-store");
      return c.body(file.body);
    }
    // The Admin's own routes have no extension. A page in place of a missing script would only hide the problem.
    if (extname(pathname)) throw new NotFoundError("Not found");
    return adminPage(c);
  };
  const widgetScript = (c: Context) => {
    c.header("Content-Type", "application/javascript; charset=utf-8");
    return c.body(readEntryFile("widget", "widget.js", staticDirs.widget));
  };

  // Pages, scripts and the health check are not part of the API contract.
  api.get("/health", (c) => c.json({ ok: true }));
  api.get("/admin", adminPage);
  api.get("/admin/*", adminFileOrPage);
  api.get("/demo", (c) => c.html(renderDemoPage(siteService.getDemoSiteToken())));
  api.get(WIDGET_PREVIEW_PATH, (c) => c.html(renderPreviewPage()));
  api.get("/widget.js", widgetScript);
  api.get("/api/widget.js", widgetScript);

  api.openapi(getWidgetConfigRoute, (c) => {
    siteService.assertSiteToken(c.req.valid("query").siteToken);
    const origin = c.req.header("Origin");
    if (origin && isWebsite(origin, c.req.url)) siteService.noteWidgetSeen(origin);
    return c.json(siteService.getWidgetConfig(), 200);
  });

  api.openapi(getAdminSettingsRoute, (c) => c.json({ settings: siteService.getAdminSettings(c.req.url) }, 200));
  api.openapi(getSiteSettingsRoute, (c) => c.json({ site: siteService.getSiteSettings(c.req.url) }, 200));

  api.openapi(getWidgetSettingsRoute, (c) => c.json(siteService.getAdminWidgetSettings(), 200));
  api.openapi(saveWidgetSettingsRoute, (c) => {
    siteService.saveWidgetSettings(c.req.valid("json"));
    return c.json(siteService.getAdminWidgetSettings(), 200);
  });

  return api;
}
