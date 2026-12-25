import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { ADMIN_SECURITY, errorResponses } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import type { BackupService } from "./backup-service.js";

const downloadBackupRoute = createRoute({
  method: "get",
  path: "/api/admin/backup",
  operationId: "downloadBackup",
  tags: ["Backup"],
  summary: "Download a copy of the database",
  description:
    "Holds secrets: visitors' details, the address that leads are sent to, and the Admin's password hash. " +
    "The answer starts when the copy is complete. Answers 409 while another backup is being made or downloaded. " +
    "The connection is closed if the client reads nothing for about 5 minutes.",
  security: ADMIN_SECURITY,
  responses: {
    200: {
      description: "A SQLite database, as an attachment named janua-backup-YYYYMMDD-HHmmss.db (the time in UTC).",
      content: { "application/vnd.sqlite3": { schema: z.string().meta({ format: "binary" }) } },
    },
    ...errorResponses(401, 403, 409),
  },
});

export function createBackupApi({ backupService }: { backupService: BackupService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(downloadBackupRoute, async (c) => {
    const headers = { "Content-Type": "application/vnd.sqlite3", "Cache-Control": "no-store" };
    // Hono answers HEAD with this handler and drops the body, so nothing would ever read or cancel a backup.
    if (c.req.method === "HEAD") return c.body(null, 200, headers);

    const { fileName, sizeBytes, content } = await backupService.create(c.req.raw.signal);
    return c.body(content, 200, {
      ...headers,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Content-Length": String(sizeBytes),
    });
  });

  return api;
}
