import { client } from "../api-client/client.gen.js";
import { toApiError } from "./api-error.js";

client.setConfig({
  // The Admin is served by the API's own server.
  baseUrl: window.location.origin,
  credentials: "include",
});
client.interceptors.error.use((error, response) => toApiError(error, response?.status));

/** The generated client, set up. Import it from here, never from `api-client/`, where it may not be set up yet. */
export * from "../api-client/index.js";
