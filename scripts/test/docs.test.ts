import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../..");
const ON_GITHUB = "https://github.com/markd88/janua/blob/main/";

const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  cwd: REPO,
  encoding: "utf8",
});
const files = [...new Set(listed.trim().split("\n"))].filter((file) => existsSync(join(REPO, file)));
const read = (file: string) => readFileSync(join(REPO, file), "utf8");

/** Without code and comments, whose brackets are not links and whose `#` is no heading. */
const prose = (file: string) =>
  read(file)
    .replace(/^ *```[\s\S]*?^ *```/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "");

/** The anchors that GitHub makes of the headings. */
function anchorsOf(file: string): string[] {
  return [...prose(file).matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
    heading
      .replace(/[`*]/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replace(/ /g, "-"),
  );
}

function linksOf(file: string): string[] {
  if (!file.endsWith(".md")) {
    // The Admin links to the documents on GitHub.
    return [...read(file).matchAll(/https:\/\/github\.com\/markd88\/janua\/blob\/main\/[^"'`\s]+/g)].map(
      ([url]) => url,
    );
  }
  const text = prose(file);
  return [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:href|src)="([^"]+)"/g)].map(([, link]) => link);
}

function problemOf(file: string, link: string): string | undefined {
  const isOnGithub = link.startsWith(ON_GITHUB);
  if (!isOnGithub && /^(https?:|mailto:)/.test(link)) return undefined;
  const [path, anchor] = (isOnGithub ? link.slice(ON_GITHUB.length) : link).split("#");
  const from = isOnGithub ? REPO : join(REPO, dirname(file));
  const target = path ? relative(REPO, join(from, path)) : file;
  if (!files.some((name) => name === target || name.startsWith(`${target}/`))) return `${file}: no file ${link}`;
  if (anchor && !anchorsOf(target).includes(anchor)) return `${file}: no heading ${link}`;
  return undefined;
}

describe("the public documents", () => {
  it("every link in the public documents leads somewhere", () => {
    const sources = files.filter((file) => file.endsWith(".md") || /^packages\/admin\/src\/.*\.tsx?$/.test(file));
    const problems = sources.flatMap((file) => linksOf(file).map((link) => problemOf(file, link)));

    expect(problems.filter(Boolean)).toEqual([]);
  });

  it("the documents that programs and settings name are there", () => {
    const isSource =
      /^(packages\/\w+\/src\/.*\.tsx?|scripts\/[^/]+\.sh|\.github\/.*\.yml|\.env\.example|docker-compose\.yml)$/;
    const named = files
      .filter((file) => isSource.test(file))
      .flatMap((file) => read(file).match(/\b(?:docs\/[\w/-]+|[A-Z]{4,})\.md\b/g) ?? []);

    // Such as the refusal of a newer database, which sends people to docs/upgrading.md.
    expect(named).toContain("docs/upgrading.md");
    expect(named.filter((name) => !files.includes(name))).toEqual([]);
  });

  it("documents every variable of Docker Compose", () => {
    const compose = read("docker-compose.yml");
    const names = new Set([...compose.matchAll(/\$\{(\w+)[:}]/g)].map(([, name]) => name));
    const texts = [".env.example", ...files.filter((file) => file.endsWith(".md"))].map(read).join("\n");

    expect([...names].filter((name) => !texts.includes(name))).toEqual([]);
  });
});
