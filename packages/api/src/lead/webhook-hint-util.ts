import { isIP } from "node:net";
import { webhookKind } from "../clients/webhook/webhook-format.js";

/** The last part of a Slack or Discord address is a token of 24 or more characters. Four of a few would be too many. */
const MIN_TOKEN_LENGTH = 16;

/**
 * What the Admin may show of the address, so that the merchant recognises it. Null without one. `url` is empty or
 * valid. Any part of an address that Janua does not know can be the secret, also the first part of its host.
 */
export function webhookHint(url: string): string | null {
  const kind = webhookKind(url);
  if (kind === "none") return null;
  const { hostname, pathname } = new URL(url);
  if (kind === "webhook") return shortHost(hostname);
  const token = pathname.split("/").at(-1) ?? "";
  return token.length >= MIN_TOKEN_LENGTH ? `${hostname}/…${token.slice(-4)}` : hostname;
}

/** The whole host if there is nothing to hide in it, or else its last two labels. */
function shortHost(hostname: string): string {
  const labels = hostname.split(".");
  if (labels.length <= 2 || isIP(hostname.replace(/^\[|\]$/g, ""))) return hostname;
  return `…${labels.slice(-2).join(".")}`;
}
