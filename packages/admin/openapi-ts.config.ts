// Generates src/api-client from the API contract. Run it with `pnpm gen:api-client`.
// The generator is installed in packages/api-client-generator, so its types cannot be imported here.
export default {
  input: "../api/openapi.json",
  output: { path: "src/api-client", module: { extension: ".js" } },
  // The other endpoints are for the widget.
  parser: { filters: { operations: { include: ["/^[A-Z]+ /api/admin//"] } } },
  plugins: [
    { name: "@hey-api/client-fetch", throwOnError: true },
    "@hey-api/typescript",
    { name: "@hey-api/sdk", responseStyle: "data" },
  ],
};
