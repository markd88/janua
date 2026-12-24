import { load, type CheerioAPI } from "cheerio/slim";

/** More open elements than any real page has. The time to parse grows with their number times the size of the page. */
const MAX_OPEN_ELEMENTS = 5_000;

const VOID_ELEMENTS = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));

// Taken from cheerio's types, because the package that declares them is not a dependency of this one.
type MarkupDocument = ReturnType<CheerioAPI["root"]>[number];
export type MarkupNode = MarkupDocument | MarkupDocument["children"][number];
export type MarkupElement = Extract<MarkupNode, { attribs: unknown }>;

/**
 * Parses HTML or XML from someone else's website. It uses the smaller of cheerio's two parsers, and callers go through
 * the nodes with `walk` instead of selectors, because both the other parser and the selectors take many seconds for a
 * page made to be slow, and the whole server would wait. Throws for a page that is nested too deeply.
 */
export function parseMarkup(markup: string, options: { isXml: boolean }): MarkupNode {
  assertNotTooDeep(markup);
  return load(markup, options.isXml ? { xml: true } : undefined).root()[0]!;
}

/** Counts from above: some elements that are never closed in the text are closed by the parser. */
function assertNotTooDeep(markup: string): void {
  const open = new Map<string, number>();
  let total = 0;
  for (const [, slash, rawName = ""] of markup.matchAll(/<(\/?)([a-z][^\s/>]*)/gi)) {
    const name = rawName.toLowerCase();
    if (VOID_ELEMENTS.has(name)) continue;
    const count = open.get(name) ?? 0;
    if (slash && count === 0) continue;
    const change = slash ? -1 : 1;
    open.set(name, count + change);
    total += change;
    if (total > MAX_OPEN_ELEMENTS) throw new Error("The markup is nested too deeply");
  }
}

/** Visits a node and everything in it in document order, elements a second time at their end. */
export function* walk(
  root: MarkupNode,
  isSkipped: (element: MarkupElement) => boolean = () => false,
): Generator<{ node: MarkupNode; isEnd: boolean }> {
  // Not recursive, because the stack would not be enough for every page.
  const pending: Array<{ node: MarkupNode; isEnd: boolean }> = [{ node: root, isEnd: false }];
  for (let step = pending.pop(); step; step = pending.pop()) {
    const { node, isEnd } = step;
    if (!isEnd && isElement(node) && isSkipped(node)) continue;
    yield step;
    if (isEnd || !("children" in node)) continue;
    pending.push({ node, isEnd: true });
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      pending.push({ node: node.children[index]!, isEnd: false });
    }
  }
}

export function isElement(node: MarkupNode): node is MarkupElement {
  return "attribs" in node;
}

/** The text in a node on one line. */
export function lineOf(node: MarkupNode): string {
  let text = "";
  for (const { node: inner } of walk(node)) if (inner.type === "text") text += inner.data;
  return text.replace(/\s+/g, " ").trim();
}
