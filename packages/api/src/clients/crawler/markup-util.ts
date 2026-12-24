import { DomHandler, Parser } from "htmlparser2";

/** Twice as many as browsers accept. The parser gets slower with every open element, and the whole server waits. */
const MAX_DEPTH = 1_000;
/** More than any real page has, and few enough for the list described at `LimitedDomHandler`. */
const MAX_CONTEXT_SWITCHES = 20_000;
const CONTEXT_SWITCHES = new Set("svg math mi mo mn ms mtext annotation-xml foreignobject desc title".split(" "));

// Taken from the parser's types, because the package that declares them is not a dependency of this one.
type MarkupDocument = DomHandler["root"];
export type MarkupNode = MarkupDocument | MarkupDocument["children"][number];
export type MarkupElement = Extract<MarkupNode, { attribs: unknown }>;

/** The markup cannot be read, because it is made in a way that would hold up the server. */
export class MarkupError extends Error {
  override name = "MarkupError";
}

/**
 * Builds the tree, and stops the parser at markup that would take it very long: at elements nested too deeply, and at
 * too many elements that switch between HTML and SVG or MathML. The parser keeps a list of those that does not get
 * shorter when they are closed by the end of the element around them.
 */
class LimitedDomHandler extends DomHandler {
  private depth = 0;
  private contextSwitches = 0;

  override onopentag(name: string, attribs: Record<string, string>): void {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new MarkupError("The markup is nested too deeply");
    if (CONTEXT_SWITCHES.has(name)) this.contextSwitches += 1;
    if (this.contextSwitches > MAX_CONTEXT_SWITCHES) throw new MarkupError("The markup has too much SVG or MathML");
    super.onopentag(name, attribs);
  }

  override onclosetag(): void {
    this.depth -= 1;
    super.onclosetag();
  }
}

/** Parses HTML or XML from someone else's website. Throws a `MarkupError` for markup that is made to be slow. */
export function parseMarkup(markup: string, options: { isXml: boolean }): MarkupNode {
  const handler = new LimitedDomHandler(undefined, { xmlMode: options.isXml });
  new Parser(handler, { xmlMode: options.isXml }).end(markup);
  return handler.root;
}

/** Visits a node and everything in it in document order, elements a second time at their end. */
export function* walk(
  root: MarkupNode,
  isSkipped: (element: MarkupElement) => boolean = () => false,
): Generator<{ node: MarkupNode; isEnd: boolean }> {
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

export function toOneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
