import { isElement, parseMarkup, toOneLine, walk, type MarkupElement, type MarkupNode } from "./markup-util.js";

export interface Sitemap {
  pages: string[];
  /** Filled for an index, which lists other sitemaps instead of pages. */
  sitemaps: string[];
}

/**
 * Reads a sitemap.xml, at most `maxEntries` addresses. Undefined for anything else, such as a page that says that there
 * is none. Rejects like `parseMarkup`.
 */
export async function parseSitemap(xml: string, maxEntries: number, signal: AbortSignal): Promise<Sitemap | undefined> {
  const document = await parseMarkup(xml, { isXml: true, signal });
  for (const root of childElements(document)) {
    if (nameOf(root) === "urlset") return { pages: locationsIn(root, "url", maxEntries), sitemaps: [] };
    if (nameOf(root) === "sitemapindex") return { pages: [], sitemaps: locationsIn(root, "sitemap", maxEntries) };
  }
  return undefined;
}

function locationsIn(root: MarkupElement, entryName: string, maxEntries: number): string[] {
  const locations: string[] = [];
  for (const entry of childElements(root)) {
    if (nameOf(entry) !== entryName) continue;
    for (const field of childElements(entry)) {
      if (locations.length >= maxEntries) return locations;
      const location = nameOf(field) === "loc" ? textOf(field) : "";
      if (location) locations.push(location);
    }
  }
  return locations;
}

function textOf(element: MarkupElement): string {
  let text = "";
  for (const { node } of walk(element)) if (node.type === "text") text += node.data;
  return toOneLine(text);
}

function childElements(node: MarkupNode): MarkupElement[] {
  return "children" in node ? node.children.filter(isElement) : [];
}

/** Without the prefix of a namespace. */
function nameOf(element: MarkupElement): string {
  return element.name.split(":").at(-1)!.toLowerCase();
}
