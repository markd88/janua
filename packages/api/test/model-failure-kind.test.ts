import { expect, it } from "vitest";
import { LlmRequestError, ModelUnavailableError } from "../src/clients/llm/llm-types.js";
import { modelFailureKind } from "../src/clients/llm/model-failure-kind.js";

/** What `fetch` throws when the network fails. */
const networkError = (code: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code }) });
const brokenSocket = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" });
const stalledBody = Object.assign(new Error("Body Timeout Error"), { code: "UND_ERR_BODY_TIMEOUT" });
/** A cause without a code, such as that of a port that `fetch` blocks. */
const blockedPort = new TypeError("fetch failed", { cause: new Error("bad port") });
const requestError = (status: number, code?: string) => new LlmRequestError("Refused", { status, code });

it.each([
  ["a time limit", new DOMException("Too late", "TimeoutError"), "timeout"],
  ["a time limit as the cause", new Error("x", { cause: new DOMException("Too late", "TimeoutError") }), "timeout"],
  ["a network timeout", networkError("UND_ERR_HEADERS_TIMEOUT"), "timeout"],
  ["a connection timeout", networkError("ETIMEDOUT"), "timeout"],
  ["HTTP 408", requestError(408), "timeout"],
  ["HTTP 504", requestError(504), "timeout"],
  ["a wrong key", requestError(401), "refused"],
  ["an unknown model", requestError(404), "refused"],
  ["a quota", requestError(429), "refused"],
  ["a refusal whose code looks like one of the network", requestError(400, "ETIMEDOUT"), "refused"],
  ["a model that is not installed", new ModelUnavailableError("Not installed"), "refused"],
  ["a refused connection", networkError("ECONNREFUSED"), "unreachable"],
  ["an unknown host", networkError("ENOTFOUND"), "unreachable"],
  ["a connection that breaks", networkError("UND_ERR_SOCKET"), "unreachable"],
  ["an answer that breaks off", new TypeError("terminated", { cause: brokenSocket }), "other"],
  ["an answer that stalls", new TypeError("terminated", { cause: stalledBody }), "timeout"],
  ["a certificate that nobody signed", networkError("DEPTH_ZERO_SELF_SIGNED_CERT"), "unreachable"],
  ["https at a server that speaks http", networkError("ERR_SSL_WRONG_VERSION_NUMBER"), "unreachable"],
  ["a port that fetch blocks", blockedPort, "unreachable"],
  ["another TypeError", new TypeError("x is not a function"), "other"],
  ["HTTP 500", requestError(500), "other"],
  ["an answer that cannot be read", new SyntaxError("Unexpected token"), "other"],
  ["something that is no error", "down", "other"],
  ["nothing", undefined, "other"],
])("calls %s %s", (_, error, kind) => expect(modelFailureKind(error)).toBe(kind));
