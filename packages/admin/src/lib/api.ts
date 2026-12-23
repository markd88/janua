import { client } from "../api-client/client.gen.js";
import { toApiError, unreadableResponseError } from "./api-error.js";

client.setConfig({
  // The Admin is served by the API's own server.
  baseUrl: window.location.origin,
  credentials: "include",
  // Not by the type of the response: a web page, for example from a proxy, would then count as data.
  parseAs: "json",
});
// Every answer is an object, except 204, which has no body. The generated client turns any other missing body into {},
// which would count as data, and the code that reads an answer relies on an object. JSON.parse throws for no body.
client.interceptors.response.use(async (response) => {
  if (!response.ok || response.status === 204) return response;
  const body: unknown = JSON.parse(await response.clone().text());
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw unreadableResponseError();
  return response;
});
client.interceptors.error.use((error, response) => toApiError(error, response?.status));

/** The generated client, set up. Import it from here, never from `api-client/`, where it may not be set up yet. */
export * from "../api-client/index.js";
