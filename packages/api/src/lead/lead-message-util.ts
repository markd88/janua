import type { ChatKind } from "../clients/webhook/webhook-format.js";
import type { LeadRecord } from "./lead-types.js";

const MAX_MESSAGE_CHARACTERS = 1_000;

interface ChatRules {
  escape: (text: string) => string;
  /** For a text of several lines, whose starts can have a meaning too. */
  escapeLines: (text: string) => string;
  maxCharacters: number;
}

const CHAT_RULES: Record<ChatKind, ChatRules> = {
  slack: {
    // Enough to stop mentions and links with another text. `*` and `_` can still make a text bold or italic, which only
    // changes its look, and Slack has no escape for them.
    escape: escapeForSlack,
    escapeLines: escapeForSlack,
    maxCharacters: Infinity,
  },
  discord: {
    escape: escapeForDiscord,
    // "- ", "+ " and "1. " would start a list. The other marks of a line are escaped everywhere.
    escapeLines: (text) => escapeForDiscord(text).replace(/(?<=^[^\S\r\n]*)[-+]|(?<=^[^\S\r\n]*\d+)\./gm, "\\$&"),
    maxCharacters: 2_000,
  },
};

/**
 * The lead as a text for people in a chat. A visitor wrote the values, so they are escaped by the chat's rules, and
 * the message comes last: nothing in it can pass for a line that Janua adds.
 */
export function leadMessage(lead: LeadRecord, options: { kind: ChatKind; publicBaseUrl: string }): string {
  const { escape, escapeLines, maxCharacters } = CHAT_RULES[options.kind];
  const details = [
    ["New lead", lead.name],
    ["Email", lead.email],
    ["Phone", lead.phone],
    ["Company", lead.company],
  ]
    .flatMap(([label, value]) => (value ? `${label}: ${escape(toOneLine(value))}` : []))
    .join("\n");
  const link = options.publicBaseUrl ? `\n\nOpen in Janua: ${options.publicBaseUrl}/admin/leads` : "";
  const heading = `${link}\n\nMessage:\n`;
  const message = escapeLines(cut(lead.message, MAX_MESSAGE_CHARACTERS));
  // The link stays whole, because a part of it could lead somewhere else, and at least a "…" of the message fits.
  return cut(cut(details, maxCharacters - heading.length - 1) + heading + message, maxCharacters);
}

function escapeForSlack(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * Escapes markdown, so that the text shows as typed and `[text](address)` does not hide an address. In a link Discord
 * would show the backslashes and open the wrong address, so there only the brackets change, to what they are in an
 * address. As for Discord, a link ends at a space or a "<".
 */
function escapeForDiscord(text: string): string {
  return text.replace(/(https?:\/\/[^\s<]+)|[\\*_~`|>[\]()#]/g, (match, link?: string) =>
    link ? link.replaceAll("[", "%5B").replaceAll("]", "%5D") : `\\${match}`,
  );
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
