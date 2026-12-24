import { isIP } from "node:net";
import { isPrivateIpAddress } from "../../common/net/private-address.js";

export interface DeliverWebhookOptions {
  timeoutMs?: number;
  allowPrivateNetwork?: boolean;
}

/** The receiver answered, but not with a 2xx. */
export class WebhookResponseError extends Error {
  constructor(readonly status: number) {
    super(`Lead webhook failed with HTTP ${status}`);
    this.name = "WebhookResponseError";
  }
}

/** Posts `payload` as JSON. Throws when the URL is unsafe or the receiver does not answer with a 2xx. */
export async function deliverWebhook(
  url: string,
  payload: unknown,
  options: DeliverWebhookOptions = {},
): Promise<void> {
  const target = url.trim();
  if (!target) {
    throw new Error("Lead webhook URL is empty");
  }
  assertSafeWebhookUrl(target, options);

  const response = await fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
  });

  if (!response.ok) {
    throw new WebhookResponseError(response.status);
  }
}

export function assertSafeWebhookUrl(
  url: string,
  options: Pick<DeliverWebhookOptions, "allowPrivateNetwork"> = {},
): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Lead webhook URL must use http or https");
  }

  // fetch refuses such a URL, and quotes all of it in the error.
  if (parsed.username || parsed.password) {
    throw new Error("Lead webhook URL must not contain a username or password");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLocalHostname(hostname)) {
    throw new Error("Lead webhook URL must not target local hostnames");
  }

  if (!options.allowPrivateNetwork && isIP(hostname) && isPrivateIpAddress(hostname)) {
    throw new Error("Lead webhook URL must not target private or link-local IP ranges");
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}
