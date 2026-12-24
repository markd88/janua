import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { buildOpenApiDocument, serializeOpenApiDocument } from "../src/openapi/generate.js";
import { createTestApp } from "./test-app.js";

interface JsonSchema {
  $ref?: string;
  type?: string;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
}

interface Operation {
  path: string;
  method: string;
  operationId?: string;
  summary?: string;
  description?: string;
  security?: Record<string, string[]>[];
  parameters?: { name: string; in: string; required?: boolean; schema: Record<string, unknown> }[];
  requestBody?: { required?: boolean; content: Record<string, { schema: JsonSchema }> };
  responses: Record<string, { content?: Record<string, { schema: JsonSchema }> }>;
}

const document = buildOpenApiDocument();
const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => ({ ...(operation as Operation), path, method })),
);

function operation(operationId: string): Operation {
  const found = operations.find((candidate) => candidate.operationId === operationId);
  if (!found) throw new Error(`No operation ${operationId}`);
  return found;
}

describe("OpenAPI contract", () => {
  test("the committed openapi.json matches the code", () => {
    expect(JSON.parse(readFileSync("openapi.json", "utf8"))).toEqual(buildOpenApiDocument());
  });

  test("the output is stable: sorted keys and a final newline", () => {
    const text = serializeOpenApiDocument(document);

    expect(serializeOpenApiDocument(buildOpenApiDocument())).toBe(text);
    expect(text.endsWith("}\n")).toBe(true);
    expect(readFileSync("openapi.json", "utf8")).toBe(text);
    JSON.parse(text, (_key, value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        expect(Object.keys(value)).toEqual(Object.keys(value).sort());
      }
      return value;
    });
  });

  test("every operation has a unique operationId", () => {
    const ids = operations.map(({ operationId }) => operationId);

    expect(ids.length).toBeGreaterThan(0);
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every JSON error response references the shared Error schema", () => {
    for (const { operationId, responses } of operations) {
      const errors = Object.entries(responses).filter(([status]) => Number(status) >= 400);

      expect(errors.length, operationId).toBeGreaterThan(0);
      for (const [status, { content }] of errors) {
        expect(content?.["application/json"]?.schema, `${operationId} ${status}`).toEqual({
          $ref: "#/components/schemas/Error",
        });
      }
    }
  });

  test("operations with a request body, and only those, can answer that it is too large", () => {
    for (const { operationId, requestBody, responses } of operations) {
      expect("413" in responses, operationId).toBe(requestBody !== undefined);
    }
  });

  test("list endpoints share the pagination shape", () => {
    for (const id of ["listLeads", "listQaPairs", "listConversationMessages"]) {
      const { parameters = [], responses } = operation(id);
      const schema = responses["200"].content?.["application/json"].schema;

      expect(Object.keys(schema?.properties ?? {}).sort(), id).toEqual(["items", "pagination"]);
      expect(schema?.properties?.items.type, id).toBe("array");
      expect(schema?.properties?.pagination, id).toEqual({ $ref: "#/components/schemas/Pagination" });

      const query = Object.fromEntries(parameters.filter((p) => p.in === "query").map((p) => [p.name, p.schema]));
      expect(query.page, id).toMatchObject({ type: "integer", minimum: 1, default: 1 });
      expect(query.limit, id).toMatchObject({ type: "integer", minimum: 1, maximum: 100, default: 20 });
    }
  });

  test("covers every JSON route of the app and nothing else", () => {
    const served = createTestApp()
      .app.routes.filter(
        ({ method, path }) => method !== "ALL" && path.startsWith("/api/") && path !== "/api/widget.js",
      )
      .map(({ method, path }) => `${method} ${path.replace(/:(\w+)/g, "{$1}")}`);

    expect(operations.map(({ method, path }) => `${method.toUpperCase()} ${path}`).sort()).toEqual(
      [...new Set(served)].sort(),
    );
  });

  test("admin operations other than login and logout require a session or an API key", () => {
    for (const { operationId, path, security } of operations) {
      const isProtected = path.startsWith("/api/admin/") && !["adminLogin", "adminLogout"].includes(operationId ?? "");

      expect(security, operationId).toEqual(
        isProtected ? [{ adminSession: [] }, { adminApiKey: [] }, { adminBearer: [] }] : undefined,
      );
    }
    expect(Object.keys(document.components?.securitySchemes ?? {}).sort()).toEqual([
      "adminApiKey",
      "adminBearer",
      "adminSession",
    ]);
  });

  test("chat is declared as an event stream that documents every event", () => {
    const { description, requestBody, responses } = operation("sendChatMessage");

    expect(requestBody?.required).toBe(true);
    expect(requestBody?.content["application/json"].schema).toEqual({ $ref: "#/components/schemas/ChatRequest" });
    expect(Object.keys(responses["200"].content ?? {})).toEqual(["text/event-stream"]);
    for (const event of ["token", "sources", "lead", "done", "error"]) expect(description).toContain(`\`${event}\``);
  });

  test("creating returns 201 and deleting returns 204 without a body", () => {
    for (const id of ["createQaPair", "submitLead"]) expect(Object.keys(operation(id).responses)).toContain("201");
    for (const id of ["deleteQaPair", "deleteLead"])
      expect(operation(id).responses["204"]).not.toHaveProperty("content");
  });

  test("every JSON field is camelCase", () => {
    const names: string[] = [];
    JSON.stringify(document, (key, value: unknown) => {
      if (key === "properties" && value) names.push(...Object.keys(value));
      return value;
    });

    expect(names).toContain("businessName");
    // The lead counts are keyed by the status values, one of which has an underscore.
    expect(names.filter((name) => !/^[a-z][a-zA-Z]*$/.test(name))).toEqual(["not_interested"]);
  });
});
