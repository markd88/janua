import { isElement, lineOf, parseMarkup, walk, type MarkupElement, type MarkupNode } from "./markup-util.js";

export interface PageText {
  title: string;
  sections: Array<{ heading: string; text: string }>;
  /** Every link of the page as written, also those in parts that are left out of the text, such as the menu. */
  links: string[];
  /** What the links are relative to, if the page says so itself. */
  baseHref?: string;
}

const DROPPED = names("script style noscript template svg iframe head title nav header footer aside form");
const HEADINGS = names("h1 h2 h3 h4");
const LINES = names("br li tr dt dd option");
const PARAGRAPHS = names(
  "address article blockquote details dialog div dl fieldset figcaption figure h5 h6 hr main ol p pre section summary " +
    "table ul",
);
const CELLS = names("td th");

/** Takes the text out of a page and cuts it into sections at its headings, `h1` to `h4`. */
export function htmlToText(html: string): PageText {
  const document = parseMarkup(html, { isXml: false });
  const links: string[] = [];
  let baseHref: string | undefined;
  let title = "";
  let firstHeading = "";
  for (const { node, isEnd } of walk(document, (element) => element.name === "svg")) {
    if (isEnd || !isElement(node)) continue;
    const { href } = node.attribs;
    if (node.name === "a" && href !== undefined) links.push(href);
    if (node.name === "base") baseHref ??= href;
    if (node.name === "title") title ||= lineOf(node);
    if (node.name === "h1") firstHeading ||= lineOf(node);
  }
  return { title: title || firstHeading, sections: readSections(findContent(document)), links, baseHref };
}

/** The `main` element, or else the articles, or else the whole page. */
function findContent(document: MarkupNode): MarkupNode[] {
  for (const name of ["main", "article"]) {
    const found: MarkupNode[] = [];
    const steps = walk(document, (element) => {
      if (isDropped(element)) return true;
      if (element.name !== name) return false;
      // Skipped, because an article inside this one is already part of it.
      found.push(element);
      return true;
    });
    for (const step of steps) void step;
    if (found.length > 0) return found;
  }
  return [document];
}

function readSections(roots: MarkupNode[]): PageText["sections"] {
  const sections = [{ heading: "", text: "" }];
  let isInHeading = false;
  for (const root of roots) {
    for (const { node, isEnd } of walk(root, isDropped)) {
      const section = sections.at(-1)!;
      if (node.type === "text") {
        section[isInHeading ? "heading" : "text"] += node.data.replace(/\s+/g, " ");
      } else if (isElement(node)) {
        if (HEADINGS.has(node.name)) {
          isInHeading = !isEnd;
          if (!isEnd) sections.push({ heading: "", text: "" });
        } else {
          section[isInHeading ? "heading" : "text"] += separatorOf(node, isEnd);
        }
      }
    }
  }
  return sections
    .map(({ heading, text }) => ({ heading: heading.replace(/\s+/g, " ").trim(), text: tidy(text) }))
    .filter(({ heading, text }) => heading || text);
}

function isDropped({ name, attribs }: MarkupElement): boolean {
  return DROPPED.has(name) || attribs.hidden !== undefined || attribs["aria-hidden"] === "true";
}

function separatorOf({ name }: MarkupElement, isEnd: boolean): string {
  if (PARAGRAPHS.has(name)) return "\n\n";
  if (LINES.has(name)) return isEnd ? "" : "\n";
  return CELLS.has(name) ? " " : "";
}

function tidy(text: string): string {
  return text
    .replace(/ +/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function names(list: string): Set<string> {
  return new Set(list.split(" "));
}
