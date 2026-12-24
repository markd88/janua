/** As much as RFC 9309 asks for. */
const MAX_CHARACTERS = 500 * 1024;
const MAX_RULES = 1_000;

interface Rule {
  isAllowed: boolean;
  /** The text between the `*` signs of the path. */
  parts: Part[];
  isWholePath: boolean;
  length: number;
}

interface Part {
  text: string;
  /** For each position, how many characters at the start of the text also end there. See `findPart`. */
  overlaps: Uint32Array;
}

/** Whether a robot may read an address of the site. */
export type RobotsRules = (url: URL) => boolean;

/**
 * Reads a robots.txt as RFC 9309 describes: the groups for `robotName` count, or else those for `*`. The longest rule
 * that matches decides, and "allow" wins a tie. Text without a rule allows everything. Only the first 500 KiB and the
 * first 1,000 rules of a robot count.
 */
export function parseRobots(text: string, robotName: string): RobotsRules {
  const own: Rule[] = [];
  const general: Rule[] = [];
  const ownName = robotName.toLowerCase();
  let hasOwnGroup = false;
  let isOwn = false;
  let isGeneral = false;
  let isReadingNames = false;

  for (const line of withoutExcess(text).split(/\r\n|\r|\n/)) {
    const [content = ""] = line.split("#", 1);
    const colon = content.indexOf(":");
    if (colon < 0) continue;
    const field = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();

    if (field === "user-agent") {
      // Several names in a row share the rules that follow.
      if (!isReadingNames) isOwn = isGeneral = false;
      isReadingNames = true;
      isOwn ||= value.toLowerCase() === ownName;
      isGeneral ||= value === "*";
      hasOwnGroup ||= isOwn;
    } else if (field === "allow" || field === "disallow") {
      isReadingNames = false;
      if (!value) continue;
      const isAllowed = field === "allow";
      if (isOwn && own.length < MAX_RULES) own.push(parseRule(value, isAllowed));
      if (isGeneral && general.length < MAX_RULES) general.push(parseRule(value, isAllowed));
    }
  }

  // The first that matches is then the one that decides.
  const rules = (hasOwnGroup ? own : general).sort(
    (a, b) => b.length - a.length || Number(b.isAllowed) - Number(a.isAllowed),
  );
  return (url) => {
    const path = encodePath(url.pathname + url.search);
    return rules.find((rule) => matches(rule, path))?.isAllowed ?? true;
  };
}

/** Also drops the line that is cut off: "Disallow: /" could be the start of a much narrower rule. */
function withoutExcess(text: string): string {
  if (text.length <= MAX_CHARACTERS) return text;
  const start = text.slice(0, MAX_CHARACTERS);
  return start.slice(0, Math.max(start.lastIndexOf("\n"), start.lastIndexOf("\r"), 0));
}

function parseRule(value: string, isAllowed: boolean): Rule {
  const path = encodePath(value).replace(/\*+/g, "*");
  const isWholePath = path.endsWith("$");
  const parts = (isWholePath ? path.slice(0, -1) : path).split("*").map(parsePart);
  return { isAllowed, parts, isWholePath, length: path.length };
}

/** Takes a time that grows with the length of the rule and of the path, not with their product. */
function matches({ parts, isWholePath }: Rule, path: string): boolean {
  const [first, ...others] = parts;
  if (!first || !path.startsWith(first.text)) return false;
  let position = first.text.length;
  const last = isWholePath ? others.pop() : undefined;
  if (isWholePath && !last) return path.length === position;

  for (const part of others) {
    const found = findPart(part, path, position);
    if (found < 0) return false;
    position = found + part.text.length;
  }
  return !last || (path.length - last.text.length >= position && path.endsWith(last.text));
}

function parsePart(text: string): Part {
  const overlaps = new Uint32Array(text.length);
  let overlap = 0;
  for (let index = 1; index < text.length; index += 1) {
    while (overlap > 0 && text[index] !== text[overlap]) overlap = overlaps[overlap - 1]!;
    if (text[index] === text[overlap]) overlap += 1;
    overlaps[index] = overlap;
  }
  return { text, overlaps };
}

/**
 * Like `path.indexOf(text, position)`, but with the Knuth-Morris-Pratt method: after a mismatch it does not go back in
 * the path. `indexOf` can take the product of both lengths for a rule that almost matches in many places.
 */
function findPart({ text, overlaps }: Part, path: string, position: number): number {
  if (!text) return position;
  let matched = 0;
  for (let index = position; index < path.length; index += 1) {
    while (matched > 0 && path[index] !== text[matched]) matched = overlaps[matched - 1]!;
    if (path[index] === text[matched]) matched += 1;
    if (matched === text.length) return index - matched + 1;
  }
  return -1;
}

/** One way of writing for a letter outside ASCII, which a rule may hold as it is or encoded. */
function encodePath(path: string): string {
  return path.replace(/[^\x21-\x7e]+/g, encodeURIComponent).replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase());
}
