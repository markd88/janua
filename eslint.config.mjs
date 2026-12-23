import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import checkFile from "eslint-plugin-check-file";
import { join } from "node:path";
import tseslint from "typescript-eslint";

const HTTP_FRAMEWORK = ["hono", "hono/**", "@hono/**"];

const domainElement = { element: { type: "domain" } };
const file = (...categories) => ({ file: { categories } });

// Who may not import what inside the API package (default: allowed).
const layerPolicies = [
  // HTTP handlers go through a service, never straight to storage or external systems.
  {
    from: file("api"),
    disallow: { to: [file("dao"), { element: { type: ["clients", "db"] } }] },
    message: "*-api.ts must go through a service, not import a DAO, a client or db/",
  },
  // Business logic, storage and clients stay independent of the web framework.
  {
    from: [file("service", "dao"), { element: { type: "clients" } }],
    disallow: { to: { module: { origin: "external", source: HTTP_FRAMEWORK } } },
    message: "services, DAOs and clients must not import hono",
  },
  // Services know nothing about the HTTP shape built on top of them.
  {
    from: file("service"),
    disallow: { to: file("api", "dto") },
    message: "*-service.ts must not import *-api.ts or *-dto.ts",
  },
  // Clients wrap external systems and hold no business knowledge.
  {
    from: { element: { type: "clients" } },
    disallow: { to: domainElement },
    message: "clients/ must not import a domain folder",
  },
  // A domain's tables are private to it; other domains ask its service.
  {
    from: domainElement,
    disallow: {
      to: { element: { type: "domain", captured: { domain: "!{{from.element.captured.domain}}" } }, ...file("dao") },
    },
    message: "a domain must not import another domain's DAO",
  },
  // Cross-cutting code is shared by every domain, so it depends on none.
  {
    from: { element: { type: "common" } },
    disallow: { to: domainElement },
    message: "common/ must not import a domain folder",
  },
];

const feature = { element: { type: "feature" } };

// The same for the Admin (default: allowed). Of several policies that match an import, the last one decides.
const adminPolicies = [
  // Without `from`, a policy applies to every file, also to app.tsx.
  {
    disallow: { to: { element: { type: "feature", fileInternalPath: "!index.ts" } } },
    message: "import a feature through its index.ts",
  },
  {
    from: feature,
    disallow: {
      to: { element: { type: "feature", captured: { feature: "!{{from.element.captured.feature}}" } } },
    },
    message: "a feature must not import another feature",
  },
  // Dependencies point one way: routes, then features, then components, then lib.
  {
    from: feature,
    disallow: { to: { element: { type: "routes" } } },
    message: "a feature must not import routes/",
  },
  {
    from: { element: { type: "components" } },
    disallow: { to: { element: { type: ["routes", "feature"] } } },
    message: "components/ must not import routes/ or a feature",
  },
  {
    from: { element: { type: "lib" } },
    disallow: { to: { element: { type: ["routes", "feature", "components"] } } },
    message: "lib/ must not import routes/, a feature or components/",
  },
  // The rules above say nothing about code in other places, so there must be none.
  {
    disallow: { to: { element: { type: "unlisted" } } },
    message: "put this file in routes/, features/<name>/, components/ or lib/",
  },
  // Elsewhere the client may not be set up yet.
  {
    disallow: { to: { element: { type: "api-client" } } },
    message: "import the API client from lib/api.ts, not from api-client/",
  },
  {
    from: { element: { type: "lib", fileInternalPath: "api.ts" } },
    allow: { to: { element: { type: "api-client" } } },
  },
];

const namingRules = {
  // One file-naming style; ignoreMiddleExtensions lets x.test.ts and x.d.ts through.
  "check-file/filename-naming-convention": ["error", { "**/*": "KEBAB_CASE" }, { ignoreMiddleExtensions: true }],
  // The same style for folders.
  "check-file/folder-naming-convention": ["error", { "**/": "KEBAB_CASE" }],
};

export default tseslint.config(
  { ignores: ["**/dist/**", "packages/admin/src/api-client/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/api/src/**/*.ts"],
    plugins: { boundaries },
    settings: {
      "boundaries/root-path": import.meta.dirname,
      // Imports are written with a .js suffix; without this resolver the targets are unknown and every rule passes.
      "import/resolver": { typescript: { project: join(import.meta.dirname, "packages/api/tsconfig.json") } },
      "boundaries/dependency-nodes": ["import", "export", "dynamic-import"],
      "boundaries/elements": [
        { type: "clients", pattern: "packages/api/src/clients" },
        { type: "common", pattern: "packages/api/src/common" },
        { type: "db", pattern: "packages/api/src/db" },
        // Every other folder is a domain (first match wins), so a new one is covered without editing this list.
        { type: "domain", pattern: "packages/api/src/*", capture: ["domain"] },
      ],
      "boundaries/files": ["api", "service", "dao", "dto"].map((layer) => ({
        category: layer,
        pattern: `**/*-${layer}.ts`,
      })),
    },
    rules: {
      // Keeps the api → service → dao layering and the domain borders. checkAllOrigins covers npm packages;
      // checkInternals covers imports within one folder, where most api → dao mistakes would happen.
      "boundaries/dependencies": [
        "error",
        { default: "allow", checkAllOrigins: true, checkInternals: true, policies: layerPolicies },
      ],
    },
  },
  {
    files: ["packages/admin/src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      "boundaries/root-path": import.meta.dirname,
      // Needed for the same reason as in the API package.
      "import/resolver": { typescript: { project: join(import.meta.dirname, "packages/admin/tsconfig.json") } },
      "boundaries/dependency-nodes": ["import", "export", "dynamic-import"],
      "boundaries/elements": [
        { type: "routes", pattern: "packages/admin/src/routes" },
        { type: "feature", pattern: "packages/admin/src/features/*", capture: ["feature"] },
        { type: "components", pattern: "packages/admin/src/components" },
        { type: "lib", pattern: "packages/admin/src/lib" },
        { type: "api-client", pattern: "packages/admin/src/api-client" },
        // Any other folder, and files directly in features/ (first match wins).
        { type: "unlisted", pattern: "packages/admin/src/*" },
      ],
      // The plugin skips files it cannot classify: without this, app.tsx and any new folder could import anything.
      "boundaries/files": [{ category: "admin", pattern: "packages/admin/src/**" }],
    },
    rules: {
      // Imports within one feature or folder are not checked, so a feature may use its own files freely.
      "boundaries/dependencies": ["error", { default: "allow", policies: adminPolicies }],
    },
  },
  {
    files: ["packages/*/{src,test}/**/*.{ts,tsx,js,mjs}", "scripts/**/*.{ts,js,mjs}"],
    plugins: { "check-file": checkFile },
    rules: namingRules,
  },
  {
    // Files ESLint cannot parse still have to be named in kebab-case (generated migrations are exempt).
    files: ["packages/*/{src,test}/**/*.{css,html,json,svg}", "scripts/**/*.sh"],
    ignores: ["packages/api/src/db/migrations/**"],
    plugins: { "check-file": checkFile },
    processor: "check-file/eslint-processor-check-file",
    rules: namingRules,
  },
);
