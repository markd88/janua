// What a release is called and says. `.github/workflows/release.yml` publishes what this prints.
// Usage: node scripts/release-info.ts <tag> [--notes]
// Node.js runs this file as it is and before anything is installed: no packages, and only types that can be stripped.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPOSITORY_URL = "https://github.com/markd88/janua";

export interface ReleaseInfo {
  /** Without the `v`. */
  version: string;
  /** What the image is called besides `version`: `0.2` and `latest`, each only if no later version has it. */
  aliases: string[];
  /** The section of the CHANGELOG, without its heading, with links that work outside the repository. */
  notes: string;
}

type Version = [major: number, minor: number, patch: number];

/** Throws an Error that says what to correct. `tags` are all tags of the repository, with or without this one. */
export function releaseInfo(input: {
  tag: string;
  codeVersion: string;
  changelog: string;
  tags: string[];
}): ReleaseInfo {
  const { tag, codeVersion, changelog, tags } = input;
  const released = parseTag(tag);
  // Quoted, because a line break in the tag must not begin a line of its own in the log of the workflow.
  if (!released) throw new Error(`The tag ${JSON.stringify(tag)} must look like v0.2.0`);

  const version = released.join(".");
  if (version !== codeVersion) {
    throw new Error(`The tag ${tag} does not match the version ${codeVersion} in packages/api/package.json`);
  }

  const later = tags.map(parseTag).filter((other) => other !== null && isLater(other, released)) as Version[];
  const [major, minor] = released;
  const aliases: string[] = [];
  if (!later.some((other) => other[0] === major && other[1] === minor)) aliases.push(`${major}.${minor}`);
  if (later.length === 0) aliases.push("latest");

  return { version, aliases, notes: notesOf(version, tag, changelog) };
}

/** Null for anything but `vX.Y.Z`, also for versions before a release, such as `v0.3.0-rc.1`. */
function parseTag(tag: string): Version | null {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
  return match && [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isLater(a: Version, b: Version): boolean {
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

function notesOf(version: string, tag: string, changelog: string): string {
  const [, ...sections] = `\n${changelog}`.split("\n## ");
  const section = sections.find((text) => text.startsWith(`${version} (`));
  if (!section) throw new Error(`CHANGELOG.md has no section "## ${version} (<date>)"`);

  const notes = section.split("\n").slice(1).join("\n").trim();
  if (!notes) throw new Error(`The section of ${version} in CHANGELOG.md is empty`);

  // A complete address stays as it is.
  const changelogUrl = `${REPOSITORY_URL}/blob/${tag}/CHANGELOG.md`;
  return notes.replace(/\]\(([^)\s]+)/g, (_link, target: string) => `](${new URL(target, changelogUrl).href}`);
}

function main([tag = "", option]: string[]): void {
  const root = join(import.meta.dirname, "..");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  // Without all tags, a fix of an old version would become `latest`.
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("This clone may lack tags. Check the repository out with fetch-depth: 0");
  }

  const { version, aliases, notes } = releaseInfo({
    tag,
    codeVersion: JSON.parse(readFileSync(join(root, "packages/api/package.json"), "utf8")).version,
    changelog: readFileSync(join(root, "CHANGELOG.md"), "utf8"),
    tags: git("tag", "--list").split("\n"),
  });
  console.log(option === "--notes" ? notes : `version=${version}\naliases=${aliases.join(" ")}`);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
