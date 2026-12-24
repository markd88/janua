import { DomHandler, Parser } from "htmlparser2";
import { createWorkBudget, type WorkBudget } from "./work-budget.js";

const CHUNK_CHARACTERS = 32 * 1024;
/** About thirty times what the parser needs for an ordinary page of 2 MB on a developer's computer. */
const MAX_PARSE_MS = 1_000;
/** Twice as many as browsers accept. The parser gets slower with every open element, and the whole server waits. */
const MAX_DEPTH = 1_000;
/** More than any real page has, and few enough for the list described at `LimitedDomHandler`. */
const MAX_CONTEXT_SWITCHES = 20_000;
/** The parser compares the name of each with those of all open elements. */
const MAX_UNMATCHED_CLOSING_TAGS = 1_000;
const CONTEXT_SWITCHES = new Set("svg math mi mo mn ms mtext annotation-xml foreignobject desc title".split(" "));

// Taken from the parser's types, because the package that declares them is not a dependency of this one.
type MarkupDocument = DomHandler["root"];
export type MarkupNode = MarkupDocument | MarkupDocument["children"][number];
export type MarkupElement = Extract<MarkupNode, { attribs: unknown }>;

/** The markup cannot be read, because it is made in a way that would hold up the server. */
export class MarkupError extends Error {
  override name = "MarkupError";
}

/** The parser took too long, for a reason that the other limits do not cover. */
export class MarkupTimeoutError extends MarkupError {
  override name = "MarkupTimeoutError";
}

/**
 * Builds the tree, and stops the parser at markup that would take it very long: at elements nested too deeply, and at
 * too many elements that switch between HTML and SVG or MathML. The parser keeps a list of those that does not get
 * shorter when they are closed by the end of the element around them.
 */
class LimitedDomHandler extends DomHandler {
  /** How many elements were closed so far. */
  closedElements = 0;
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
    this.closedElements += 1;
    super.onclosetag();
  }
}

class LimitedParser extends Parser {
  private unmatchedClosingTags = 0;

  constructor(
    private readonly handler: LimitedDomHandler,
    isXml: boolean,
  ) {
    super(handler, { xmlMode: isXml });
  }

  override onclosetag(start: number, endIndex: number): void {
    const { closedElements } = this.handler;
    super.onclosetag(start, endIndex);
    if (this.handler.closedElements > closedElements) return;
    this.unmatchedClosingTags += 1;
    if (this.unmatchedClosingTags > MAX_UNMATCHED_CLOSING_TAGS) {
      throw new MarkupError("The markup has too many closing tags without an opening one");
    }
  }
}

/**
 * Parses HTML or XML from someone else's website, and lets the server do other work in between. Rejects with a
 * `MarkupError` for markup that is made to be slow, and with the reason of the signal once that is aborted.
 */
export async function parseMarkup(
  markup: string,
  options: { isXml: boolean; signal: AbortSignal },
): Promise<MarkupNode> {
  const { isXml, signal } = options;
  const handler = new LimitedDomHandler(undefined, { xmlMode: isXml });
  const parser = new LimitedParser(handler, isXml);
  const budget = createWorkBudget(signal, MAX_PARSE_MS);
  for (let start = 0; start < markup.length; start += CHUNK_CHARACTERS) {
    parser.write(markup.slice(start, start + CHUNK_CHARACTERS));
    // What is parsed to its end is used, however long that took.
    const isLast = start + CHUNK_CHARACTERS >= markup.length;
    if (!isLast && budget.isSpent()) throw new MarkupTimeoutError("The markup took too long to parse");
    if (budget.needsPause()) await budget.pause();
  }
  parser.end();
  await budget.pause();
  return handler.root;
}

/** Calls `visit` for each step of `walk`, and lets the server do other work in between. */
export async function visitAll(
  steps: ReturnType<typeof walk>,
  budget: WorkBudget,
  visit: (node: MarkupNode, isEnd: boolean) => void = () => {},
): Promise<void> {
  let count = 0;
  for (const { node, isEnd } of steps) {
    visit(node, isEnd);
    count += 1;
    // Looking at the clock takes longer than most steps.
    if (count % 1_000 === 0 && budget.needsPause()) await budget.pause();
  }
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
