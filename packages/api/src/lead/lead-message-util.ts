import type { ChatKind } from "../clients/webhook/webhook-format.js";
import type { LeadRecord } from "./lead-types.js";

const MAX_MESSAGE_CHARACTERS = 1_000;

const CHAT_RULES: Record<ChatKind, { escape: (text: string) => string; maxCharacters: number }> = {
  slack: {
    // Enough to stop mentions and links with another text. `*` and `_` can still make a text bold or italic, which only
    // changes its look, and Slack has no escape for them.
    escape: (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    maxCharacters: Infinity,
  },
  discord: {
    // Markdown, so that the text shows as typed and `[text](address)` does not hide an address.
    escape: (text) => text.replace(/[\\*_~`|>[\]()#]/g, "\\$&"),
    maxCharacters: 2_000,
  },
};

/** The lead as a text for people in a chat. A visitor wrote the values, so they are escaped by the chat's rules. */
export function leadMessage(lead: LeadRecord, options: { kind: ChatKind; publicBaseUrl: string }): string {
  const { escape, maxCharacters } = CHAT_RULES[options.kind];
  const details = [
    ["New lead", lead.name],
    ["Email", lead.email],
    ["Phone", lead.phone],
    ["Company", lead.company],
  ].flatMap(([label, value]) => (value ? `${label}: ${escape(toOneLine(value))}` : []));
  const text = [...details, "", escape(cut(lead.message, MAX_MESSAGE_CHARACTERS))].join("\n");
  const link = options.publicBaseUrl ? `\n\nOpen in Janua: ${options.publicBaseUrl}/admin/leads` : "";
  // The link stays whole: a part of it could lead somewhere else.
  return cut(text, maxCharacters - link.length) + link;
}

/** A line break in a detail could pass for the next detail. */
function toOneLine(value: string): string {
  return value.replace(/\s+/g, " ");
}

/** At most `maxCharacters`, the `…` included. Keeps a backslash with the character that it escapes. */
function cut(text: string, maxCharacters: number): string {
  if (text.length <= maxCharacters) return text;
  let kept = "";
  // With the `u` flag, a character that takes two, such as an emoji, is one match.
  for (const [piece] of text.matchAll(/\\?./gsu)) {
    if (kept.length + piece.length >= maxCharacters) break;
    kept += piece;
  }
  return `${kept}…`;
}
