export const WEBHOOK_KINDS = ["none", "slack", "discord", "webhook"] as const;

/** Who reads the webhook: nobody, a chat that wants a text, or a program that wants the data. */
export type WebhookKind = (typeof WEBHOOK_KINDS)[number];

export type ChatKind = Extract<WebhookKind, "slack" | "discord">;

const DISCORD_HOSTS = ["discord.com", "ptb.discord.com", "canary.discord.com", "discordapp.com"];

/** The kind of receiver at `url`, which is empty or valid. */
export function webhookKind(url: string): WebhookKind {
  if (!url) return "none";
  const { hostname, pathname } = new URL(url);
  if (hostname === "hooks.slack.com") return "slack";
  if (DISCORD_HOSTS.includes(hostname) && pathname.startsWith("/api/webhooks/")) return "discord";
  return "webhook";
}

/** Discord's message flag SUPPRESS_EMBEDS. */
const DISCORD_NO_EMBEDS = 1 << 2;

/**
 * The JSON that makes the chat show `text`, which must already be escaped for it. A visitor wrote part of the text, so
 * it mentions nobody, and its links have no preview, whose title and image the visitor would choose.
 */
export function chatBody(kind: ChatKind, text: string) {
  return kind === "slack"
    ? { text, unfurl_links: false, unfurl_media: false }
    : { content: text, allowed_mentions: { parse: [] }, flags: DISCORD_NO_EMBEDS };
}
