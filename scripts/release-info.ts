// What a release is called and says. `.github/workflows/release.yml` publishes what this prints.
// Usage: node scripts/release-info.ts <tag> [--notes]
//        node scripts/release-info.ts <tag> --check-branch
//        node scripts/release-info.ts <tag> --check [<image> [<architecture>...]]
// The second refuses a commit that is not on `main`, as far as it was fetched. The third asks GitHub and the registry whether the version may be published. It needs `gh`, `docker` and GITHUB_SHA,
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

/** What the registry says of an image. Its `revision` is the commit, and empty if the image does not say it. */
export type RegistryAnswer =
  { kind: "found"; revision: string } | { kind: "not-found" } | { kind: "unclear"; reason: string };

/** What GitHub's API says of the package that holds the images: the tags of all of them, or that there is none. */
export type PackagesAnswer =
  { kind: "listed"; tags: Set<string> } | { kind: "no-package" } | { kind: "unclear"; reason: string };

/**
 * What to do about a version, of which some may be published already. Throws an Error if nothing may be.
 * - `proceed`: push the images and give them their names.
 * - `heal`: an earlier run for this commit published the image and then failed. Leave the image as it is, because
 *   people may have it, and do the rest.
 *
 * Neither source is enough alone. For a package that does not exist, the registry can answer 403, as it does for one
 * that may not be read. GitHub's API is documented for public packages, and may not know of a private one.
 */
export function releaseAction(input: {
  tag: string;
  /** The commit that is being released. */
  sha: string;
  /** Whether the tag has a release, also a draft: GitHub makes one of a release whose tag was deleted. */
  isReleased: boolean;
  /** The name of the image that people use. */
  name: string;
  /** What the registry says of each image that may exist, by the name of the image. */
  images: Map<string, RegistryAnswer>;
  packages: PackagesAnswer;
}): "proceed" | "heal" {
  const { tag, sha, isReleased, name, images, packages } = input;
  const newVersion =
    "release a new patch version: raise it in packages/api/package.json, add its section to CHANGELOG.md and push its tag";
  const advice = `A released version is never replaced: ${newVersion}`;
  if (isReleased) throw new Error(`${tag} already has a release, which may be a draft. ${advice}`);

  const originOf = (revision: string) => (revision ? `commit ${revision}` : "an unknown commit");
  const main = images.get(name);
  if (main?.kind === "found" && main.revision !== sha) {
    throw new Error(`${name} is already published, from ${originOf(main.revision)}, and this is ${sha}. ${advice}`);
  }

  const hasNoPackage = packages.kind === "no-package" && ![...images.values()].some(({ kind }) => kind === "found");
  for (const [image, answer] of images) {
    if (answer.kind === "unclear" && !hasNoPackage) {
      const reason = packages.kind === "unclear" ? `${answer.reason}; GitHub's API: ${packages.reason}` : answer.reason;
      throw new Error(`Could not find out whether ${image} is published: ${reason}. Run this again later`);
    }
    if (answer.kind === "not-found" && packages.kind === "listed" && packages.tags.has(tagOf(image))) {
      throw new Error(
        `Could not read ${image}: GitHub lists it, but the registry does not find it. Run this again later`,
      );
    }
  }

  for (const [image, answer] of images) {
    if (answer.kind !== "found" || answer.revision === sha) continue;
    const origin = `${image} is from ${originOf(answer.revision)}, and this is ${sha}.`;
    // The image that people use is of this commit, so the version is out.
    if (main?.kind === "found") throw new Error(`${origin} ${advice}`);
    throw new Error(
      `${origin} An earlier run left it there and did not finish: ${tagOf(name)} was not released. ` +
        `Remove the version ${tagOf(image)} of the package on GitHub and run this again, or ${newVersion}`,
    );
  }
  return main?.kind === "found" ? "heal" : "proceed";
}

function tagOf(image: string): string {
  return image.slice(image.lastIndexOf(":") + 1);
}

function askPackages(image: string): PackagesAnswer {
  const [, owner, name] = /^ghcr\.io\/([^/]+)\/([^/]+)$/.exec(image) ?? [];
  if (!owner || !name) throw new Error(`The image ${JSON.stringify(image)} must look like ghcr.io/owner/name`);

  // The wrong one of the two paths could look like "no package".
  const account = spawnSync("gh", ["api", `users/${owner}`, "--jq", ".type"], { encoding: "utf8" });
  if (account.error) throw account.error;
  const accounts = { User: "users", Organization: "orgs" }[account.stdout.trim()];
  if (account.status !== 0 || !accounts) {
    return { kind: "unclear", reason: account.stderr.trim() || "unknown owner" };
  }

  const path = `${accounts}/${owner}/packages/container/${name}/versions?per_page=100`;
  // An answer of another form is an error, not an empty list.
  const tags = 'if type == "array" then .[].metadata.container.tags[] else error("not a list of versions") end';
  const listed = spawnSync("gh", ["api", "--paginate", path, "--jq", tags], { encoding: "utf8" });
  if (listed.error) throw listed.error;
  if (listed.status === 0) return { kind: "listed", tags: new Set(listed.stdout.split("\n").filter(Boolean)) };
  // Only this answer means that there is no package. An unknown owner is another 404.
  if (listed.stderr.trim() === "gh: Package not found. (HTTP 404)") return { kind: "no-package" };
  return { kind: "unclear", reason: listed.stderr.trim() };
}

function askRegistry(image: string): RegistryAnswer {
  const args = ["buildx", "imagetools", "inspect", "--format", "{{json .Image}}", image];
  const { status, stdout, stderr, error } = spawnSync("docker", args, { encoding: "utf8" });
  if (error) throw error;
  if (status !== 0) {
    // Not any "not found": a host, a program or a page of the sign-in can be missing too.
    const isNotFound =
      stderr.split(/\r?\n/).includes(`ERROR: ${image}: not found`) || /\b(manifest|name) unknown\b/i.test(stderr);
    return isNotFound ? { kind: "not-found" } : { kind: "unclear", reason: stderr.trim() };
  }

  // One configuration, or one for each architecture by its name.
  type Config = { config?: { Labels?: Record<string, string> } };
  const answer = JSON.parse(stdout) as Config | Record<string, Config>;
  const configs = "config" in answer ? [answer as Config] : Object.values(answer as Record<string, Config>);
  const revisions = new Set(configs.map((image) => image.config?.Labels?.["org.opencontainers.image.revision"] ?? ""));
  return { kind: "found", revision: [...revisions].join(" and ") };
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
  const isReleased = releases.split("\n").includes(tag);
  const name = `${image}:${version}`;
  const names = image ? [name, ...architectures.map((arch) => `${name}-${arch}`)] : [];
  const images = new Map(names.map((candidate) => [candidate, askRegistry(candidate)]));
  const packages: PackagesAnswer = image ? askPackages(image) : { kind: "no-package" };
  return releaseAction({ tag, sha, isReleased, name, images, packages });
}

/** Throws an Error if the commit that is checked out is not on `main`. For an annotated tag, that is its commit. */
function checkBranch(tag: string, git: (...args: string[]) => string): void {
  const branch = "refs/remotes/origin/main";
  if (!git("for-each-ref", branch)) throw new Error(`Cannot tell what is on main. Fetch main to ${branch}`);

  const commit = git("rev-parse", "HEAD");
  const { status, stderr } = spawnSync("git", ["merge-base", "--is-ancestor", commit, branch], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (status === 0) return;
  // Anything but 1 is a failure of Git, not an answer.
  if (status !== 1) throw new Error(`Could not find out whether ${commit} is on main: ${stderr.trim()}`);
  throw new Error(
    `The tag ${JSON.stringify(tag)} would release the commit ${commit}, which is not on main. ` +
      "Bring it to main, wait for CI, and tag the commit that is there",
  );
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

  if (option === "--check-branch") return checkBranch(tag, git);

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
