import { client } from "../api-client/client.gen.js";
import { toApiError, unreadableResponseError } from "./api-error.js";

client.setConfig({
  // The Admin is served by the API's own server.
  baseUrl: window.location.origin,
  credentials: "include",
  // Not by the type of the response: a web page, for example from a proxy, would then count as data.
  parseAs: "json",
});
// The generated client turns a missing body into {}, which would count as data. Only 204 means that there is none.
client.interceptors.response.use(async (response) => {
  if (response.ok && response.status !== 204 && !(await response.clone().text())) throw unreadableResponseError();
  return response;
});
client.interceptors.error.use((error, response) => toApiError(error, response?.status));

/** The generated client, set up. Import it from here, never from `api-client/`, where it may not be set up yet. */
export * from "../api-client/index.js";
