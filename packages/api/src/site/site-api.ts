import { Hono, type Context } from "hono";
import type { AppConfig } from "../common/config/config-types.js";
import { renderDemoPage } from "./demo-page.js";
import type { SiteService } from "./site-service.js";
import { readAsset } from "./static-asset-util.js";

export function createSiteApi({ siteService, config }: { siteService: SiteService; config: AppConfig }): Hono {
  const api = new Hono();
  const { staticDirs } = config;

  const adminPage = (c: Context) => c.html(readAsset("admin", "index.html", staticDirs.admin));
  const script = (c: Context, source: string) => {
    c.header("Content-Type", "application/javascript; charset=utf-8");
    return c.body(source);
  };
  const widgetScript = (c: Context) => script(c, readAsset("widget", "widget.js", staticDirs.widget));

  api.get("/health", (c) => c.json({ ok: true }));

  api.get("/admin", adminPage);
  api.get("/admin/admin.js", (c) => script(c, readAsset("admin", "admin.js", staticDirs.admin)));
  api.get("/admin/*", adminPage);
  api.get("/demo", (c) => c.html(renderDemoPage(siteService.getDemoSiteToken())));
  api.get("/widget.js", widgetScript);
  api.get("/api/widget.js", widgetScript);

  api.get("/api/widget-config", (c) => {
    siteService.assertSiteToken(c.req.query("siteToken"));
    return c.json(siteService.getWidgetConfig());
  });

  api.get("/api/admin/settings", (c) => c.json({ settings: siteService.getAdminSettings(c.req.url) }));
  api.get("/api/admin/site", (c) => c.json({ site: siteService.getSiteSettings(c.req.url) }));

  return api;
}
