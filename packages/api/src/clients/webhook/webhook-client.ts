import { isIP } from "node:net";
import { isPrivateIpAddress } from "../../common/net/private-address.js";

/** As many as fetch follows. */
const MAX_REDIRECTS = 20;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SETTING_HINT = "(JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK allows that)";

export interface DeliverWebhookOptions {
  timeoutMs?: number;
  /** Also accept local and private addresses. */
  allowPrivateNetwork?: boolean;
}

/** The URL, or one that it redirects to, must not be used. */
export class UnsafeWebhookUrlError extends Error {
  override name = "UnsafeWebhookUrlError";
}

/** The receiver answered, but not with a 2xx. */
export class WebhookResponseError extends Error {
  constructor(readonly status: number) {
    super(`Lead webhook failed with HTTP ${status}`);
    this.name = "WebhookResponseError";
  }
}

/**
 * Whether the same delivery may succeed later, given what `deliverWebhook` threw. Not when the receiver refused it, for
 * example because the URL is wrong. Without an answer, such as after a network error or a timeout, it may.
 */
export function isTemporaryFailure(error: unknown): boolean {
  if (error instanceof UnsafeWebhookUrlError) return false;
  if (!(error instanceof WebhookResponseError)) return true;
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

/**
 * Posts `payload` as JSON. Throws when the URL or one that it redirects to is unsafe, or the receiver does not answer
 * with a 2xx.
 */
export async function deliverWebhook(
  url: string,
  payload: unknown,
  options: DeliverWebhookOptions = {},
): Promise<void> {
  const target = url.trim();
  if (!target) {
    throw new Error("Lead webhook URL is empty");
  }
  const response = await post(target, JSON.stringify(payload), options);
  if (!response.ok) {
    throw new WebhookResponseError(response.status);
  }
}

/** Follows redirects as fetch does, but checks the address of each one first. */
async function post(url: string, json: string, options: DeliverWebhookOptions): Promise<Response> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 5_000);
  let target = url;
  let request: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body: json };
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    assertSafeWebhookUrl(target, options);
    const response = await fetch(target, { ...request, redirect: "manual", signal });
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;

    await response.body?.cancel();
    target = new URL(location, target).href;
    // Only 307 and 308 ask for the same request again.
    if (response.status < 307) request = { method: "GET" };
  }
  throw new Error(`Lead webhook redirects more than ${MAX_REDIRECTS} times`);
}

export function assertSafeWebhookUrl(
  url: string,
  options: Pick<DeliverWebhookOptions, "allowPrivateNetwork"> = {},
): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnsafeWebhookUrlError("Lead webhook URL must use http or https");
  }

  // fetch refuses such a URL, and quotes all of it in the error.
  if (parsed.username || parsed.password) {
    throw new UnsafeWebhookUrlError("Lead webhook URL must not contain a username or password");
  }

  if (options.allowPrivateNetwork) return;
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLocalHostname(hostname)) {
    throw new UnsafeWebhookUrlError(`Lead webhook URL must not target local hostnames ${SETTING_HINT}`);
  }
  if (isIP(hostname) && isPrivateIpAddress(hostname)) {
    throw new UnsafeWebhookUrlError(`Lead webhook URL must not target private or link-local IP ranges ${SETTING_HINT}`);
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}
