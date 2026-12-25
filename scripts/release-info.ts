// What a release is called and says. `.github/workflows/release.yml` publishes what this prints.
// Usage: node scripts/release-info.ts <tag> [--notes]
//        node scripts/release-info.ts <tag> --check [<image> [<architecture>...]]
// The second asks GitHub and the registry whether the version may be published. It needs `gh`, `docker` and GITHUB_SHA,
// and with an image a token that may read the package.
// Node.js runs this file as it is and before anything is installed: no packages, and only types that can be stripped.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPOSITORY_URL = "https://github.com/markd88/janua";
const ROOT = join(import.meta.dirname, "..");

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

type Line = { text: string; isCode: boolean };

/** A line in a code block looks like a heading or a link, and is none. */
function linesOf(markdown: string): Line[] {
  let fence: string | undefined;
  const lines = markdown.split(/\r?\n/).map((text) => {
    if (fence) {
      const end = text.trim();
      if (end.startsWith(fence) && end === fence[0]!.repeat(end.length)) fence = undefined;
      return { text, isCode: true };
    }
    // Also in an entry of a list. Text with backticks after it is not a block but inline code.
    fence = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/.exec(text)?.[1];
    return { text, isCode: fence !== undefined };
  });
  if (fence) throw new Error("CHANGELOG.md has a code block that is not closed");
  return lines;
}

function notesOf(version: string, tag: string, changelog: string): string {
  const lines = linesOf(changelog);
  const heading = /^## (\S+) \(\d{4}-\d{2}-\d{2}\)\s*$/;
  const start = lines.findIndex(({ text, isCode }) => !isCode && heading.exec(text)?.[1] === version);
  if (start === -1) throw new Error(`CHANGELOG.md has no section "## ${version} (YYYY-MM-DD)"`);

  const length = lines.slice(start + 1).findIndex(({ text, isCode }) => !isCode && text.startsWith("## "));
  const end = length === -1 ? lines.length : start + 1 + length;
  const section = lines.slice(start + 1, end);
  if (section.every(({ text, isCode }) => !isCode && /^(\s*|#+ .*)$/.test(text))) {
    throw new Error(`The section of ${version} in CHANGELOG.md is empty`);
  }

  const others = [...lines.slice(0, start), ...lines.slice(end)];
  const addresses = addressesFor(section, others);
  const notes = withCompleteLinks(section, tag).trim();
  return addresses.length > 0 ? `${notes}\n\n${withCompleteLinks(addresses, tag)}` : notes;
}

/** The lines such as `[guide]: ./docs/guide.md` that the section uses, and that stand elsewhere in the changelog. */
function addressesFor(section: Line[], others: Line[]): Line[] {
  const labelOf = ({ text, isCode }: Line) =>
    isCode ? undefined : /^ {0,3}(\[[^\]]+\]):/.exec(text)?.[1]?.toLowerCase();
  const known = new Set(section.map(labelOf));
  const used = section
    .filter(({ isCode }) => !isCode)
    .map(({ text }) => text.toLowerCase())
    .join("\n");
  return others.filter((line) => {
    const label = labelOf(line);
    if (!label || known.has(label) || !used.includes(label)) return false;
    known.add(label);
    return true;
  });
}

/** Leads every link to the files of the tag, except complete addresses. Code stays as it is. */
function withCompleteLinks(lines: Line[], tag: string): string {
  // Inline code first, so that a link in it is not taken for one.
  const codeOrLink =
    /(?<!`)(`+)(?!`)(?:(?!\n\s*\n)[^])*?(?<!`)\1(?!`)|(\]\(|^ {0,3}\[(?!\^)[^\]\n]+\]: *)(<[^>\n]*>|[^)\s]+)/gm;
  const complete = (text: string) =>
    text.replace(codeOrLink, (match, _ticks, before?: string, target?: string) =>
      before && target ? before + addressOf(target.replace(/^<|>$/g, ""), tag) : match,
    );

  const parts: Line[] = [];
  for (const { text, isCode } of lines) {
    const last = parts.at(-1);
    if (last?.isCode === isCode) last.text += `\n${text}`;
    else parts.push({ text, isCode });
  }
  return parts.map(({ text, isCode }) => (isCode ? text : complete(text))).join("\n");
}

function addressOf(target: string, tag: string): string {
  const top = `${REPOSITORY_URL}/blob/${tag}`;
  // As on GitHub, a slash at the beginning is the top of the repository, not of the website.
  const link = /^\/(?!\/)/.test(target) ? top + target : target;
  if (!URL.canParse(link, `${top}/CHANGELOG.md`)) {
    throw new Error(`CHANGELOG.md has a link that leads nowhere: ${JSON.stringify(target)}`);
  }
  return new URL(link, `${top}/CHANGELOG.md`).href;
}

/**
 * What to do about a version, of which some may be published already. Throws an Error if nothing may be.
 * - `proceed`: push the images and give them their names.
 * - `heal`: an earlier run for this commit published the image and then failed. Leave the image as it is, because
 *   people may have it, and do the rest.
 */
export function releaseAction(input: {
  tag: string;
  /** The commit that is being released. */
  sha: string;
  /** Whether the tag has a release, also a draft: GitHub makes one of a release whose tag was deleted. */
  isReleased: boolean;
  /** The name of the image that people use. */
  name: string;
  /** The commit of each image that exists, by the name of the image. Empty if the image does not say it. */
  published: Map<string, string>;
}): "proceed" | "heal" {
  const { tag, sha, isReleased, name, published } = input;
  const advice =
    "A released version is never replaced. Release a new patch version: raise it in packages/api/package.json, " +
    "add its section to CHANGELOG.md and push its tag";
  if (isReleased) throw new Error(`${tag} already has a release, which may be a draft. ${advice}`);
  for (const [image, revision] of published) {
    if (revision === sha) continue;
    const origin = revision ? `commit ${revision}` : "an unknown commit";
    throw new Error(`${image} is already published, from ${origin}, and this is ${sha}. ${advice}`);
  }
  return published.has(name) ? "heal" : "proceed";
}

/**
 * The tags of an image that is published, from GitHub and not from the registry: for a package that does not exist yet,
 * the registry can answer 403, as it does for one that may not be read.
 */
function publishedTags(image: string): Set<string> {
  const [, owner, name] = /^ghcr\.io\/([^/]+)\/([^/]+)$/.exec(image) ?? [];
  if (!owner || !name) throw new Error(`The image ${JSON.stringify(image)} must look like ghcr.io/owner/name`);
  const failure = `Could not find out which versions of ${image} are published`;

  const account = spawnSync("gh", ["api", `users/${owner}`, "--jq", ".type"], { encoding: "utf8" });
  if (account.error) throw account.error;
  const accounts = { User: "users", Organization: "orgs" }[account.stdout.trim()];
  if (account.status !== 0 || !accounts) throw new Error(`${failure}: ${account.stderr.trim() || "unknown owner"}`);

  const path = `${accounts}/${owner}/packages/container/${name}/versions?per_page=100`;
  // An answer of another form is an error, not an empty list.
  const tags = 'if type == "array" then .[].metadata.container.tags[] else error("not a list of versions") end';
  const listed = spawnSync("gh", ["api", "--paginate", path, "--jq", tags], { encoding: "utf8" });
  if (listed.error) throw listed.error;
  if (listed.status === 0) return new Set(listed.stdout.split("\n").filter(Boolean));
  // Only this answer means that nothing is published yet. An unknown owner is another 404.
  if (listed.stderr.trim() === "gh: Package not found. (HTTP 404)") return new Set();
  throw new Error(`${failure}: ${listed.stderr.trim()}`);
}

/** The commit of an image that is in the registry. Empty if the image does not say it. */
function publishedRevision(image: string): string {
  const args = ["buildx", "imagetools", "inspect", "--format", "{{json .Image}}", image];
  const { status, stdout, stderr, error } = spawnSync("docker", args, { encoding: "utf8" });
  if (error) throw error;
  // Also when it is not found: GitHub lists it, so pushing could replace an image that is there.
  if (status !== 0) throw new Error(`Could not read ${image}, which is published: ${stderr.trim()}`);

  // One configuration, or one for each architecture by its name.
  type Config = { config?: { Labels?: Record<string, string> } };
  const answer = JSON.parse(stdout) as Config | Record<string, Config>;
  const configs = "config" in answer ? [answer as Config] : Object.values(answer as Record<string, Config>);
  const revisions = new Set(configs.map((image) => image.config?.Labels?.["org.opencontainers.image.revision"] ?? ""));
  return [...revisions].join(" and ");
}

function check(tag: string, [image, ...architectures]: string[]): string {
  const version = parseTag(tag)?.join(".");
  if (!version) throw new Error(`The tag ${JSON.stringify(tag)} must look like v0.2.0`);
  const sha = process.env.GITHUB_SHA;
  if (!sha) throw new Error("GITHUB_SHA must be the commit that is being released");

  const releases = execFileSync(
    "gh",
    ["release", "list", "--limit", "1000", "--json", "tagName", "--jq", ".[].tagName"],
    { cwd: ROOT, encoding: "utf8" },
  );
  const name = `${image}:${version}`;
  const published = new Map<string, string>();
  const tags = image ? publishedTags(image) : new Set<string>();
  for (const candidate of [version, ...architectures.map((arch) => `${version}-${arch}`)]) {
    if (tags.has(candidate)) published.set(`${image}:${candidate}`, publishedRevision(`${image}:${candidate}`));
  }
  return releaseAction({ tag, sha, isReleased: releases.split("\n").includes(tag), name, published });
}

function main([tag = "", option, ...rest]: string[]): void {
  if (option === "--check") {
    console.log(`action=${check(tag, rest)}`);
    return;
  }

  const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  // Without all tags, a fix of an old version would become `latest`.
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("This clone may lack tags. Check the repository out with fetch-depth: 0");
  }

  const { version, aliases, notes } = releaseInfo({
    tag,
    codeVersion: JSON.parse(readFileSync(join(ROOT, "packages/api/package.json"), "utf8")).version,
    changelog: readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"),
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
