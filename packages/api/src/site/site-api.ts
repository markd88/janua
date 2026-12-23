import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { z } from "zod";
import type { AppConfig } from "../common/config/config-types.js";
import { ADMIN_SECURITY, errorResponses, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { renderDemoPage } from "./demo-page.js";
import type { SiteService } from "./site-service.js";
import { adminSettingsSchema, publicWidgetConfigSchema, siteSettingsSchema } from "./site-types.js";
import { readAsset } from "./static-asset-util.js";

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

export function createSiteApi({ siteService, config }: { siteService: SiteService; config: AppConfig }): OpenAPIHono {
  const api = createApiRouter();
  const { staticDirs } = config;

  const adminPage = (c: Context) => c.html(readAsset("admin", "index.html", staticDirs.admin));
  const script = (c: Context, source: string) => {
    c.header("Content-Type", "application/javascript; charset=utf-8");
    return c.body(source);
  };
  const widgetScript = (c: Context) => script(c, readAsset("widget", "widget.js", staticDirs.widget));

  // Pages, scripts and the health check are not part of the API contract.
  api.get("/health", (c) => c.json({ ok: true }));
  api.get("/admin", adminPage);
  api.get("/admin/admin.js", (c) => script(c, readAsset("admin", "admin.js", staticDirs.admin)));
  api.get("/admin/*", adminPage);
  api.get("/demo", (c) => c.html(renderDemoPage(siteService.getDemoSiteToken())));
  api.get("/widget.js", widgetScript);
  api.get("/api/widget.js", widgetScript);

  api.openapi(getWidgetConfigRoute, (c) => {
    siteService.assertSiteToken(c.req.valid("query").siteToken);
    return c.json(siteService.getWidgetConfig(), 200);
  });

  api.openapi(getAdminSettingsRoute, (c) => c.json({ settings: siteService.getAdminSettings(c.req.url) }, 200));
  api.openapi(getSiteSettingsRoute, (c) => c.json({ site: siteService.getSiteSettings(c.req.url) }, 200));

  return api;
}
