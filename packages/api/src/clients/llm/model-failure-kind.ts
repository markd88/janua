import { failureDetails } from "../../common/error/log-failure.js";
import { isNetworkErrorCode } from "../../common/net/network-error.js";
import { isTimeout } from "../../common/time/time-limit.js";
import { LlmRequestError, ModelUnavailableError } from "./llm-types.js";

export type ModelFailureKind = "timeout" | "refused" | "unreachable" | "other";

/** Why a request to the model failed. Only this may be stored: the text of a provider's error can quote a key. */
export function modelFailureKind(error: unknown): ModelFailureKind {
  if (error instanceof ModelUnavailableError) return "refused";
  // Before the codes: that of a request error is the provider's own word.
  if (error instanceof LlmRequestError) return kindOfStatus(error.status);
  if (isTimeout(error) || (error instanceof Error && isTimeout(error.cause))) return "timeout";

  const { code } = failureDetails(error);
  // Fetch says no more than this about a certificate, a TLS error or a port that it blocks: their codes differ.
  const isFailedFetch = error instanceof TypeError && error.message === "fetch failed";
  if (!isFailedFetch && !isNetworkErrorCode(code)) return "other";
  if (/TIMEOUT|TIMEDOUT/.test(code ?? "")) return "timeout";
  // What fetch throws when the connection breaks after the response has begun: so the model service was reached.
  const isBrokenOff = error instanceof TypeError && error.message === "terminated";
  return isBrokenOff ? "other" : "unreachable";
}

function kindOfStatus(status: number): ModelFailureKind {
  if (status === 408 || status === 504) return "timeout";
  return status >= 400 && status < 500 ? "refused" : "other";
}
