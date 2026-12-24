import { isElement, lineOf, parseMarkup, type MarkupElement, type MarkupNode } from "./markup-util.js";

export interface Sitemap {
  pages: string[];
  /** Filled for an index, which lists other sitemaps instead of pages. */
  sitemaps: string[];
}

/** Reads a sitemap.xml. Anything else gives no addresses. */
export function parseSitemap(xml: string): Sitemap {
  const sitemap: Sitemap = { pages: [], sitemaps: [] };
  let document: MarkupNode;
  try {
    document = parseMarkup(xml, { isXml: true });
  } catch {
    return sitemap;
  }
  for (const root of childElements(document)) {
    if (nameOf(root) === "urlset") sitemap.pages.push(...locationsIn(root, "url"));
    if (nameOf(root) === "sitemapindex") sitemap.sitemaps.push(...locationsIn(root, "sitemap"));
  }
  return sitemap;
}

function locationsIn(root: MarkupElement, entryName: string): string[] {
  return childElements(root)
    .filter((entry) => nameOf(entry) === entryName)
    .flatMap(childElements)
    .filter((field) => nameOf(field) === "loc")
    .map(lineOf)
    .filter(Boolean);
}

function childElements(node: MarkupNode): MarkupElement[] {
  return "children" in node ? node.children.filter(isElement) : [];
}

/** Without the prefix of a namespace. */
function nameOf(element: MarkupElement): string {
  return element.name.split(":").at(-1)!.toLowerCase();
}
