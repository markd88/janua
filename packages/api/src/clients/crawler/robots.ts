interface Rule {
  isAllowed: boolean;
  /** The text between the `*` signs of the path. */
  parts: string[];
  isWholePath: boolean;
  length: number;
}

/** Whether a robot may read an address of the site. */
export type RobotsRules = (url: URL) => boolean;

/**
 * Reads a robots.txt as RFC 9309 describes: the groups for `robotName` count, or else those for `*`. The longest rule
 * that matches decides, and "allow" wins a tie. Text without a rule allows everything.
 */
export function parseRobots(text: string, robotName: string): RobotsRules {
  const own: Rule[] = [];
  const general: Rule[] = [];
  let hasOwnGroup = false;
  let names: string[] = [];
  let isReadingNames = false;

  for (const line of text.split(/\r\n|\r|\n/)) {
    const [content = ""] = line.split("#", 1);
    const colon = content.indexOf(":");
    if (colon < 0) continue;
    const field = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();

    if (field === "user-agent") {
      // Several names in a row share the rules that follow.
      if (!isReadingNames) names = [];
      isReadingNames = true;
      names.push(value.toLowerCase());
      hasOwnGroup ||= value.toLowerCase() === robotName.toLowerCase();
    } else if (field === "allow" || field === "disallow") {
      isReadingNames = false;
      if (!value) continue;
      const rule = parseRule(value, field === "allow");
      if (names.includes(robotName.toLowerCase())) own.push(rule);
      if (names.includes("*")) general.push(rule);
    }
  }

  const rules = hasOwnGroup ? own : general;
  return (url) => {
    const path = encodePath(url.pathname + url.search);
    let decisive: Rule | undefined;
    for (const rule of rules) {
      if (!matches(rule, path)) continue;
      const isStronger =
        !decisive || rule.length > decisive.length || (rule.length === decisive.length && rule.isAllowed);
      if (isStronger) decisive = rule;
    }
    return decisive?.isAllowed ?? true;
  };
}

function parseRule(value: string, isAllowed: boolean): Rule {
  const path = encodePath(value);
  const isWholePath = path.endsWith("$");
  const parts = (isWholePath ? path.slice(0, -1) : path).split("*");
  return { isAllowed, parts, isWholePath, length: path.length };
}

// Not with a regular expression: one made from many `*` signs can take very long to find no match.
function matches({ parts, isWholePath }: Rule, path: string): boolean {
  const [first = "", ...others] = parts;
  if (!path.startsWith(first)) return false;
  let position = first.length;
  const last = isWholePath ? others.pop() : undefined;
  if (isWholePath && last === undefined) return path.length === position;

  for (const part of others) {
    const found = path.indexOf(part, position);
    if (found < 0) return false;
    position = found + part.length;
  }
  return last === undefined || (path.length - last.length >= position && path.endsWith(last));
}

/** One way of writing for a letter outside ASCII, which a rule may hold as it is or encoded. */
function encodePath(path: string): string {
  return path.replace(/[^\x21-\x7e]+/g, encodeURIComponent).replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase());
}
