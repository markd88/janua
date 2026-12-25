import { cutTitle } from "../../common/text/cut-title.js";
import { isElement, parseMarkup, toOneLine, walk, type MarkupElement, type MarkupNode } from "./markup-util.js";

/** The title and the headings are cut to 200 characters. */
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

/**
 * Takes the text out of a page and cuts it into sections at its headings, `h1` to `h4`. The time it takes must grow no
 * faster than the page: no step may look again at what is inside each element. Throws like `parseMarkup`.
 */
export function htmlToText(html: string): PageText {
  const document = parseMarkup(html, { isXml: false });
  return { ...readHead(document), sections: readSections(findContent(document)) };
}

function readHead(document: MarkupNode): Omit<PageText, "sections"> {
  const links: string[] = [];
  let baseHref: string | undefined;
  const title = createFirstText("title");
  const heading = createFirstText("h1");
  for (const { node, isEnd } of walk(document, (element) => element.name === "svg")) {
    title.visit(node, isEnd);
    heading.visit(node, isEnd);
    if (isEnd || !isElement(node)) continue;
    const { href } = node.attribs;
    if (node.name === "a" && href !== undefined) links.push(href);
    if (node.name === "base") baseHref ??= href;
  }
  return { title: title.result() || heading.result(), links, baseHref };
}

/** Collects, during a walk, the text of the first element with this name that has any. */
function createFirstText(name: string) {
  let found = "";
  let text = "";
  let depth = 0;
  return {
    visit(node: MarkupNode, isEnd: boolean): void {
      if (found) return;
      if (node.type === "text") {
        if (depth > 0) text += node.data;
      } else if (isElement(node) && node.name === name) {
        depth += isEnd ? -1 : 1;
        if (depth > 0) return;
        found = cutTitle(toOneLine(text));
        text = "";
      }
    },
    result: () => found,
  };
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
    // Walks to the end. Only `found` is of interest.
    while (!steps.next().done);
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
    .map(({ heading, text }) => ({ heading: cutTitle(toOneLine(heading)), text: tidy(text) }))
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
