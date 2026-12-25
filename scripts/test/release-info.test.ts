import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { releaseAction, releaseInfo, type PackagesAnswer, type RegistryAnswer } from "../release-info.js";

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

  const notesOf = (section: string, after = "") =>
    info({ changelog: `## 0.2.0 (2026-12-24)\n\n${section}\n\n## 0.1.10 (2026-12-01)\n\n- Older.\n${after}` }).notes;
  const files = "https://github.com/markd88/janua/blob/v0.2.0";

  it.each(["0.2.0 (unreleased)", "0.2.0", "0.2.0 (2026-12-24) and more", "0.2.0 (24.12.2026)"])(
    "refuses the heading %s, which has no date or more than that",
    (heading) => {
      expect(() => info({ changelog: `## ${heading}\n\n- New.\n` })).toThrow(/## 0\.2\.0 \(YYYY-MM-DD\)/);
    },
  );

  it("refuses a section that has only headings", () => {
    expect(() => notesOf("### What you must do\n\n### Fixed")).toThrow(/CHANGELOG\.md is empty/);
  });

  it.each(["```", "~~~~"])("does not end the notes, or change a link, within a code block of %s", (fence) => {
    const section = `- Before.\n\n${fence}md\n## 0.1.0 (2026-01-01)\n[a](./b.md) [c](http://)\n${fence}\n\n- After.`;

    expect(notesOf(section)).toBe(section);
  });

  it("refuses a code block that does not end, which would hide the next version", () => {
    expect(() => notesOf("```\ncode")).toThrow(/code block.*not closed/);
  });

  it("leaves a link in inline code as it is", () => {
    expect(notesOf("- Write `[a](./b.md)`, not [a](./b.md).")).toBe(`- Write \`[a](./b.md)\`, not [a](${files}/b.md).`);
  });

  it("takes a link that begins with a slash as one from the top of the repository", () => {
    expect(notesOf("- See [x](/docs/x.md#y).")).toBe(`- See [x](${files}/docs/x.md#y).`);
  });

  it("treats a link by reference like any other, wherever its address stands", () => {
    const notes = notesOf(
      "- See [x][guide], [y] and [z].\n\n[y]: ./docs/y.md",
      "\n[Guide]: /docs/x.md\n[other]: ./o.md\n",
    );

    expect(notes).toBe(`- See [x][guide], [y] and [z].\n\n[y]: ${files}/docs/y.md\n\n[Guide]: ${files}/docs/x.md`);
  });

  it.each(["[a](http://)", "[a]: http://"])("names the link %s, which leads nowhere", (link) => {
    expect(() => notesOf(`- Text\n\n${link}`)).toThrow(/CHANGELOG\.md.*"http:\/\/"/);
  });
});

describe("releaseAction", () => {
  const name = "ghcr.io/markd88/janua:0.2.0";
  const sha = "a".repeat(40);
  const other = "b".repeat(40);
  const notFound: RegistryAnswer = { kind: "not-found" };
  const unclear = { kind: "unclear", reason: "403 Forbidden" } as const;
  const noPackage: PackagesAnswer = { kind: "no-package" };
  const listed = (...tags: string[]): PackagesAnswer => ({ kind: "listed", tags: new Set(tags) });
  const decide = (images: Record<string, RegistryAnswer>, packages: PackagesAnswer, isReleased = false) =>
    releaseAction({ tag: "v0.2.0", sha, isReleased, name, images: new Map(Object.entries(images)), packages });
  /** With images that the registry shows, by their commit, and lists as GitHub does. */
  const action = (published: Record<string, string>, isReleased = false) =>
    decide(
      {
        [name]: notFound,
        ...Object.fromEntries(
          Object.entries(published).map(([image, revision]) => [image, { kind: "found", revision } as const]),
        ),
      },
      listed(...Object.keys(published).map((image) => image.split(":")[1]!)),
      isReleased,
    );

  it("proceeds when nothing is published, or only images of this commit for one architecture", () => {
    expect(action({})).toBe("proceed");
    expect(action({ [`${name}-amd64`]: sha, [`${name}-arm64`]: sha })).toBe("proceed");
  });

  it("heals a run that published the image of this commit and no release", () => {
    expect(action({ [name]: sha, [`${name}-amd64`]: sha })).toBe("heal");
  });

  it("refuses a version that has a release, also for the same commit", () => {
    expect(() => action({}, true)).toThrow(/v0\.2\.0 already has a release.*new patch version/);
    expect(() => action({ [name]: sha }, true)).toThrow(/already has a release/);
  });

  it("refuses to replace the image that people use with one of another commit, and says what to do", () => {
    expect(() => action({ [name]: other, [`${name}-arm64`]: other })).toThrow(
      new RegExp(`${name} .*${other}.*${sha}.*never replaced.*new patch version`),
    );
  });

  it("refuses to replace an image that does not say its commit", () => {
    expect(() => action({ [name]: "" })).toThrow(/unknown commit.*never replaced/);
  });

  it.each([other, ""])(
    "says of an image left over for one architecture that nothing was released: '%s'",
    (revision) => {
      const leftover = () => action({ [`${name}-arm64`]: revision });

      expect(leftover).toThrow(
        new RegExp(
          `${name}-arm64 .*${sha}.*0\\.2\\.0 was not released.*[Rr]emove .*0\\.2\\.0-arm64.*new patch version`,
        ),
      );
      expect(leftover).not.toThrow(/never replaced/);
    },
  );

  const registryAnswers = {
    "this commit": { kind: "found", revision: sha },
    "another commit": { kind: "found", revision: other },
    "not found": notFound,
    "nothing clear": unclear,
  } satisfies Record<string, RegistryAnswer>;
  const packagesAnswers = {
    "this version": listed("0.2.0"),
    "other versions": listed("0.1.10"),
    "no package": noPackage,
    "nothing clear": unclear,
  } satisfies Record<string, PackagesAnswer>;

  it.each<[keyof typeof registryAnswers, keyof typeof packagesAnswers, "proceed" | "heal" | RegExp]>([
    ["this commit", "this version", "heal"],
    ["this commit", "other versions", "heal"],
    ["this commit", "no package", "heal"],
    ["this commit", "nothing clear", "heal"],
    ["another commit", "this version", /never replaced/],
    ["another commit", "other versions", /never replaced/],
    ["another commit", "no package", /never replaced/],
    ["another commit", "nothing clear", /never replaced/],
    ["not found", "this version", /GitHub lists it/],
    ["not found", "other versions", "proceed"],
    ["not found", "no package", "proceed"],
    ["not found", "nothing clear", "proceed"],
    ["nothing clear", "this version", /Could not find out.*403 Forbidden/],
    ["nothing clear", "other versions", /Could not find out.*403 Forbidden/],
    ["nothing clear", "no package", "proceed"],
    ["nothing clear", "nothing clear", /Could not find out.*403 Forbidden.*403 Forbidden/],
  ])("the registry says '%s' and GitHub says '%s': %s", (registry, packages, expected) => {
    const decision = () => decide({ [name]: registryAnswers[registry] }, packagesAnswers[packages]);

    if (expected instanceof RegExp) expect(decision).toThrow(expected);
    else expect(decision()).toBe(expected);
  });

  it("does not believe that there is no package when the registry shows one of its images", () => {
    const images: Record<string, RegistryAnswer> = {
      [name]: unclear,
      [`${name}-amd64`]: { kind: "found", revision: sha },
    };

    expect(() => decide(images, noPackage)).toThrow(/Could not find out/);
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
    return { folder, repo, git };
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

  describe("--check-branch", () => {
    /** Puts `origin/main` where a fetch would, and checks out an annotated tag, as the workflow does. */
    function checkBranch(main: string | undefined, tag: string) {
      const { repo, git } = createRepository();
      if (main) git("update-ref", "refs/remotes/origin/main", main);
      git("-c", "tag.gpgsign=false", "tag", "--annotate", "--message", "Janua", "annotated", tag);
      git("checkout", "--quiet", "--detach", "annotated");
      return run(repo, tag, "--check-branch");
    }

    it.each(["v0.1.10", "v0.2.0"])("accepts %s, whose commit is on main, also if main has gone on", (tag) => {
      expect(checkBranch("v0.2.0", tag)).toMatchObject({ status: 0, stdout: "", stderr: "" });
    });

    it("refuses a commit that is not on main, and says what to do", () => {
      const { status, stdout, stderr } = checkBranch("v0.1.10", "v0.2.0");

      expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
      expect(stderr).toMatch(/^The tag "v0\.2\.0" [^\n]*[0-9a-f]{40}[^\n]*not on main[^\n]*\n$/);
    });

    it("does not take a main that was not fetched for a commit that is not on it", () => {
      const { status, stderr } = checkBranch(undefined, "v0.2.0");

      expect(status).toBe(1);
      expect(stderr).toContain("Fetch main");
      expect(stderr).not.toContain("not on main");
    });
  });

  describe("--check", () => {
    const IMAGE = "ghcr.io/markd88/janua";
    const sha = "a".repeat(40);
    const configOf = (revision: string) => ({
      config: { Labels: { "org.opencontainers.image.revision": revision } },
    });

    type Answers = {
      releases?: string;
      images?: Record<string, unknown>;
      /** What `gh api` says of the package. Without it: the tags of `images`, or that there is no package. */
      packageError?: string;
      tags?: string[];
      owner?: "User" | "Organization";
      error?: string;
    };

    /** Runs the check with a `gh` and a `docker` that answer from files. */
    function check(
      { releases = "", images = {}, packageError, tags, owner = "User", error }: Answers,
      ...args: string[]
    ) {
      const { folder, repo } = createRepository();
      const bin = join(folder, "bin");
      mkdirSync(bin);
      const listed = tags ?? Object.keys(images).map((name) => name.split(":")[1]);
      const refusal = packageError ?? (listed.length > 0 ? "" : "gh: Package not found. (HTTP 404)");
      writeFileSync(join(folder, "releases"), releases);
      writeFileSync(join(folder, "tags"), listed.map((tag) => `${tag}\n`).join(""));
      writeFileSync(join(folder, "refusal"), refusal);
      for (const [name, image] of Object.entries(images)) {
        writeFileSync(join(folder, name.replaceAll("/", "_")), JSON.stringify(image));
      }
      const path = `${owner === "User" ? "users" : "orgs"}/markd88/packages/container/janua/versions?per_page=100`;
      const fakes = {
        gh: `case "$*" in
  "release list "*) cat "${folder}/releases" ;;
  "api users/markd88 "*) echo ${owner} ;;
  "api --paginate ${path} "*)
    if [ -s "${folder}/refusal" ]; then echo '{"message":"no"}'; cat "${folder}/refusal" >&2; exit 1; fi
    cat "${folder}/tags" ;;
  *) echo "unexpected: gh $*" >&2; exit 2 ;;
esac`,
        docker: `for name; do :; done
file="${folder}/$(printf %s "$name" | tr / _)"
if [ -f "$file" ]; then cat "$file"; else echo "ERROR: ${error ?? "$name: not found"}" >&2; exit 1; fi`,
      };
      for (const [name, script] of Object.entries(fakes)) {
        writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
        chmodSync(join(bin, name), 0o755);
      }
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: sha };
      const script = join(repo, "scripts/release-info.ts");
      return spawnSync(process.execPath, [script, "v0.2.0", "--check", ...args], { encoding: "utf8", env });
    }

    it("proceeds with the first release, when there is no package yet and the registry answers 403", () => {
      expect(check({ error: "403 Forbidden" }, IMAGE, "amd64")).toMatchObject({
        status: 0,
        stdout: "action=proceed\n",
      });
    });

    it("proceeds when there is neither a release nor an image", () => {
      expect(check({ releases: "v0.1.10\nv0.2.01\n" }, IMAGE, "amd64")).toMatchObject({
        status: 0,
        stdout: "action=proceed\n",
      });
    });

    it("heals with the image of this commit, which holds one configuration for each architecture", () => {
      const images = { [`${IMAGE}:0.2.0`]: { "linux/amd64": configOf(sha), "linux/arm64": configOf(sha) } };

      expect(check({ images }, IMAGE, "amd64", "arm64").stdout).toBe("action=heal\n");
    });

    it("refuses an image of another commit, for one architecture or in one of several", () => {
      const other = "b".repeat(40);
      const single = check({ images: { [`${IMAGE}:0.2.0-arm64`]: configOf(other) } }, IMAGE, "amd64", "arm64");
      const mixed = { "linux/amd64": configOf(sha), "linux/arm64": configOf(other) };

      expect(single).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining(other) });
      expect(check({ images: { [`${IMAGE}:0.2.0`]: mixed } }, IMAGE)).toMatchObject({ status: 1, stdout: "" });
    });

    it("refuses an image without labels", () => {
      const result = check({ images: { [`${IMAGE}:0.2.0`]: { config: {} } } }, IMAGE);

      expect(result).toMatchObject({ status: 1, stderr: expect.stringContaining("unknown commit") });
    });

    it("refuses a version with a release, without a look at the images when none is named", () => {
      const result = check({ releases: "v0.3.0\nv0.2.0\n", error: "must not be asked" });

      expect(result).toMatchObject({ status: 1, stderr: expect.stringContaining("already has a release") });
    });

    it("proceeds when the package has other versions only", () => {
      const result = check({ tags: ["0.1.10", "0.2.00", "latest"] }, IMAGE, "amd64");

      expect(result).toMatchObject({ status: 0, stdout: "action=proceed\n" });
    });

    it("finds the image of an organization, for a fork that belongs to one", () => {
      const images = { [`${IMAGE}:0.2.0`]: configOf(sha) };

      expect(check({ images, owner: "Organization" }, IMAGE).stdout).toBe("action=heal\n");
    });

    it.each([
      "gh: You need at least read:packages scope to get a package's versions. (HTTP 403)",
      "gh: Not Found (HTTP 404)",
      "gh: Server Error (HTTP 502)",
      "error connecting to api.github.com",
    ])("stops when neither the registry nor GitHub can say what is published: %s", (packageError) => {
      const result = check({ packageError, error: "failed to authorize: 403 Forbidden" }, IMAGE);

      expect(result).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining(packageError) });
      expect(result.stderr).toContain("failed to authorize: 403 Forbidden");
    });

    it("finds an image that GitHub's API does not know of, as it may not for a private package", () => {
      const packageError = "gh: Package not found. (HTTP 404)";
      const images = { [`${IMAGE}:0.2.0`]: configOf(sha), [`${IMAGE}:0.2.0-amd64`]: configOf(sha) };
      const others = { [`${IMAGE}:0.2.0`]: configOf("b".repeat(40)) };

      expect(check({ images, packageError }, IMAGE, "amd64").stdout).toBe("action=heal\n");
      expect(check({ images: others, packageError }, IMAGE)).toMatchObject({ status: 1, stdout: "" });
    });

    it.each([
      "$name: not found",
      "unexpected status: MANIFEST_UNKNOWN: manifest unknown",
      "name unknown: no such package",
    ])("takes this answer of the registry as a clear no, whatever GitHub says: %s", (error) => {
      expect(check({ packageError: "gh: Server Error (HTTP 502)", error }, IMAGE).stdout).toBe("action=proceed\n");
    });

    it.each([
      "failed to do request: Head: dial tcp: lookup ghcr.io: no such host",
      "unexpected status from HEAD request: 502 Bad Gateway",
      "unexpected status from GET request to https://ghcr.io/token: 404 Not Found",
      "docker-credential-helper: executable file not found in $PATH",
    ])("does not take this answer of the registry for a no: %s", (error) => {
      const result = check({ tags: ["0.1.10"], error }, IMAGE);

      expect(result).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining("Could not find out") });
    });

    it.each(["failed to authorize: 403 Forbidden", "$name: not found"])(
      "stops when the registry does not show an image that GitHub lists: %s",
      (error) => {
        const result = check({ tags: ["0.2.0"], error }, IMAGE);

        expect(result).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining("Could not") });
      },
    );
  });
});
