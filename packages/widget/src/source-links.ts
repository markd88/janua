export type SourceLink = { url: string; title: string };

const MAX_LINKS = 3;
const MAX_TITLE_CHARACTERS = 60;

/** The pages to link under an answer. None under a blank one, whose place is taken by a text that came from no page. */
export function answerLinks({ content, sources }: { content: string; sources?: unknown }): SourceLink[] {
  return content.trim() ? sourceLinks(sources) : [];
}

/** The pages to link, from the `sources` the server sent with it. Anything unexpected is left out. */
export function sourceLinks(sources: unknown): SourceLink[] {
  if (!Array.isArray(sources)) return [];
  const links = new Map<string, SourceLink>();
  for (const source of sources) {
    const { type, url, title } = (source ?? {}) as { type?: unknown; url?: unknown; title?: unknown };
    if (type !== "page") continue;
    const address = webAddress(url);
    // A page is listed once per passage that was used.
    if (!address || links.has(address.href)) continue;
    const name = typeof title === "string" ? title.trim() : "";
    links.set(address.href, { url: address.href, title: cut(name || `${address.host}${address.pathname}`) });
    if (links.size === MAX_LINKS) break;
  }
  return [...links.values()];
}

/** Only `http` and `https`: a link with another scheme could run script on the merchant's page. */
function webAddress(url: unknown): URL | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const address = new URL(url);
    return address.protocol === "http:" || address.protocol === "https:" ? address : undefined;
  } catch {
    return undefined;
  }
}

function cut(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_TITLE_CHARACTERS) return text;
  return `${characters.slice(0, MAX_TITLE_CHARACTERS - 1).join("")}…`;
}
