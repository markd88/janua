import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.js";
import { FakeLlmClient } from "../clients/llm/fake-client.js";
import { loadConfig } from "../common/config/config.js";
import { closeDatabase, openDatabase } from "../db/database.js";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "../..");

export type OpenApiDocument = ReturnType<ReturnType<typeof createApp>["getOpenAPI31Document"]>;

/** The contract of every route declared with a schema. Does not depend on the machine it runs on. */
export function buildOpenApiDocument(): OpenApiDocument {
  const { version } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { version: string };
  const db = openDatabase(":memory:");
  try {
    // This directory holds no config or data files, so the config is all defaults.
    const app = createApp({ config: loadConfig({}, { cwd: here }), db, llm: new FakeLlmClient() });
    return app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: {
        title: "Janua API",
        version,
        description:
          "The API behind the Janua chat widget and Admin. Operations under /api/admin only accept same-origin requests from browsers.",
      },
    });
  } finally {
    closeDatabase(db);
  }
}

/** Sorted keys and a final newline, so that the file only changes when the contract does. */
export function serializeOpenApiDocument(document: OpenApiDocument): string {
  return `${JSON.stringify(document, sortKeys, 2)}\n`;
}

function sortKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (import.meta.main) {
  writeFileSync(join(packageDir, "openapi.json"), serializeOpenApiDocument(buildOpenApiDocument()));
}
