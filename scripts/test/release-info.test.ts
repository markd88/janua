import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { releaseInfo } from "../release-info.js";

const CHANGELOG = `# Changelog

## Unreleased

## 0.2.0 (2026-12-24)

### What you must do

- Read [the guide](./docs/upgrading.md#go-back) and [this](https://example.com/a).

## 0.1.10 (2026-12-01)

- Older.
`;

const info = (overrides: Partial<Parameters<typeof releaseInfo>[0]> = {}) =>
  releaseInfo({ tag: "v0.2.0", codeVersion: "0.2.0", changelog: CHANGELOG, tags: ["v0.2.0"], ...overrides });

describe("releaseInfo", () => {
  it("gives the first release every name", () => {
    expect(info()).toMatchObject({ version: "0.2.0", aliases: ["0.2", "latest"] });
  });

  it.each(["0.2.0", "v0.2", "v0.2.0-rc.1", "v0.2.0+1", "v00.2.0", "release-v0.2.0", "v0.2.0 latest"])(
    "refuses the tag %s",
    (tag) => {
      expect(() => info({ tag })).toThrow(/must look like v0\.2\.0/);
    },
  );

  it("refuses a tag that is not the version of the code, and names both", () => {
    expect(() => info({ codeVersion: "0.1.0" })).toThrow(/v0\.2\.0.*0\.1\.0.*packages\/api\/package\.json/);
  });

  it("refuses a version that the changelog does not have, or says nothing about", () => {
    expect(() => info({ tag: "v0.1.1", codeVersion: "0.1.1" })).toThrow(/CHANGELOG\.md/);
    expect(() => info({ changelog: "## 0.2.0 (2026-12-24)\n\n## 0.1.10 (2026-12-01)\n\n- Older.\n" })).toThrow(
      /CHANGELOG\.md/,
    );
  });

  it("does not move latest back for a fix of an older version", () => {
    expect(info({ tags: ["v0.1.10", "v0.2.0", "v0.3.0"] }).aliases).toEqual(["0.2"]);
  });

  it("does not move the minor version back either", () => {
    expect(info({ tags: ["v0.2.0", "v0.2.1"] }).aliases).toEqual([]);
  });

  it("compares versions as numbers, and ignores tags that are none", () => {
    expect(info({ tags: ["v0.1.10", "v0.1.9", "nightly", "v9.0.0-rc.1"] }).aliases).toEqual(["0.2", "latest"]);
  });

  it("takes only the section of the version, with links to the files of the tag", () => {
    const { notes } = info();

    expect(notes).toMatch(/^### What you must do/);
    expect(notes).toContain("(https://github.com/markd88/janua/blob/v0.2.0/docs/upgrading.md#go-back)");
    expect(notes).toContain("(https://example.com/a)");
    expect(notes).not.toContain("Older");
  });

  it("leads a link within the changelog to the changelog of the tag", () => {
    const changelog = "## 0.2.0 (2026-12-24)\n\n- See [before](#010-2026-12-01).\n";

    expect(info({ changelog }).notes).toBe(
      "- See [before](https://github.com/markd88/janua/blob/v0.2.0/CHANGELOG.md#010-2026-12-01).",
    );
  });
});

describe("the command", () => {
  /** A repository with the script, version 0.2.0 and the tags v0.1.10 and v0.2.0. */
  function createRepository() {
    const folder = mkdtempSync(join(tmpdir(), "janua-release-info-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const repo = join(folder, "repo");
    for (const path of ["scripts", "packages/api"]) mkdirSync(join(repo, path), { recursive: true });
    copyFileSync(join(import.meta.dirname, "../release-info.ts"), join(repo, "scripts/release-info.ts"));
    writeFileSync(join(repo, "package.json"), '{ "type": "module" }');
    writeFileSync(join(repo, "packages/api/package.json"), '{ "version": "0.2.0" }');
    writeFileSync(join(repo, "CHANGELOG.md"), CHANGELOG);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: repo });
    git("init", "--quiet");
    git("add", ".");
    for (const tag of ["v0.1.10", "v0.2.0"]) {
      git("-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "--message", tag);
      git("-c", "tag.gpgsign=false", "tag", tag);
    }
    return { folder, repo };
  }

  const run = (repo: string, ...args: string[]) =>
    spawnSync(process.execPath, [join(repo, "scripts/release-info.ts"), ...args], { encoding: "utf8" });

  it("prints the outputs of a workflow step, or only the notes", () => {
    const { repo } = createRepository();

    expect(run(repo, "v0.2.0")).toMatchObject({ status: 0, stdout: "version=0.2.0\naliases=0.2 latest\n" });
    expect(run(repo, "v0.2.0", "--notes").stdout).toMatch(/^### What you must do\n/);
  });

  it("ends with 1 and prints nothing to stdout when it refuses", () => {
    const { repo } = createRepository();

    const { status, stdout, stderr } = run(repo, "v0.3.0");

    expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
    expect(stderr).toMatch(/^[^\n]*v0\.3\.0[^\n]*\n$/);
  });

  it("refuses a clone without the history, whose tags may be missing", () => {
    const { folder, repo } = createRepository();
    const shallow = join(folder, "shallow");
    execFileSync("git", ["clone", "--quiet", "--depth", "1", `file://${repo}`, shallow]);

    expect(run(shallow, "v0.2.0")).toMatchObject({ status: 1, stderr: expect.stringContaining("fetch-depth: 0") });
  });
});
