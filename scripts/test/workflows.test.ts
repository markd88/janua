import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(import.meta.dirname, "../..", path), "utf8");

describe("the workflows", () => {
  it.each(["ci", "release"])("%s.yml uses only actions pinned to a commit, or files of this repository", (name) => {
    const used = [...read(`.github/workflows/${name}.yml`).matchAll(/uses: (.+)/g)].map(([, action]) => action);

    expect(used.length).toBeGreaterThan(0);
    for (const action of used) expect(action).toMatch(/^(\.\/\S+|[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+)$/);
  });

  it("install the version of pnpm that package.json names", () => {
    const { packageManager } = JSON.parse(read("package.json")) as { packageManager: string };

    for (const file of [".github/workflows/ci.yml", "Dockerfile"]) {
      expect(read(file)).toContain(`npm install -g ${packageManager}`);
    }
  });

  it("test the image before they push it", () => {
    const release = read(".github/workflows/release.yml");

    expect(release.indexOf("docker-smoke-test.sh")).toBeGreaterThan(release.indexOf("docker build"));
    expect(release.indexOf("docker push")).toBeGreaterThan(release.indexOf("docker-smoke-test.sh"));
    expect(release.match(/docker push/g)).toHaveLength(1);
  });

  it.each(["ci", "release"])("%s.yml puts no expression into a shell command", (name) => {
    const lines = read(`.github/workflows/${name}.yml`)
      .split("\n")
      .filter((line) => line.includes("${{"));

    // A line of a script is not `key: value`. Values reach a script through `env`.
    for (const line of lines) expect(line).toMatch(/^\s*(?!run:)[\w-]+: \S/);
  });

  it("publish nothing in a rehearsal", () => {
    const release = read(".github/workflows/release.yml");
    const publishing = release.split(/\n(?= {2}[\w-]+:\n| {6}- )/).filter((part) => /docker (login|push)/.test(part));

    // The two steps in the job of the images. The third is in the job `publish`, which is left out as a whole.
    expect(publishing).toHaveLength(3);
    for (const step of publishing.slice(0, 2)) expect(step).toContain("if: github.event_name == 'push'");
    expect(release).toMatch(/\n {2}publish:\n {4}if: github\.event_name == 'push'\n/);
  });

  it("refuse a commit that is not on main, also in a rehearsal, before anything is built", () => {
    const release = read(".github/workflows/release.yml");
    const job = release.slice(release.indexOf("\n  version:"), release.indexOf("\n  checks:"));

    expect(job).toMatch(/fetch .*refs\/heads\/main:refs\/remotes\/origin\/main\n.*--check-branch/);
    expect(job).not.toMatch(/^\s+if:/m);
    expect(release).toContain("needs: [version, checks]");
  });

  it("say in each published image which commit it is from", () => {
    const release = read(".github/workflows/release.yml");

    expect(release).toContain('--label "org.opencontainers.image.revision=$GITHUB_SHA"');
  });

  it("check what is published right before they push an image or give it a name", () => {
    const steps = read(".github/workflows/release.yml").split(/\n {6}- /);
    const before = (command: string) => steps[steps.findIndex((step) => step.includes(command)) - 1];

    for (const command of ["docker push", "imagetools create"]) expect(before(command)).toContain('--check "$IMAGE"');
  });

  it("cancel the checks of the same event and branch only", () => {
    const group = /group: (ci-.+)/.exec(read(".github/workflows/ci.yml"))![1]!;
    const groupOf = (workflow: string, event_name: string, ref: string) =>
      group.replace(/\$\{\{ github\.(\w+) \}\}/g, (_, key: string) => ({ workflow, event_name, ref })[key]!);
    const release = groupOf("Release", "push", "refs/tags/v0.2.0");

    expect(group).toMatch(/github\.ref \}\}$/);
    // A rehearsal that was started with `--ref v0.2.0`.
    expect(groupOf("Release", "workflow_dispatch", "refs/tags/v0.2.0")).not.toBe(release);
    expect(groupOf("CI", "push", "refs/tags/v0.2.0")).not.toBe(release);
    // Without anything that differs between two pushes, the later one takes the place of the earlier one.
    expect(group.match(/\$\{\{ [^}]+ \}\}/g)).toEqual([
      "${{ github.workflow }}",
      "${{ github.event_name }}",
      "${{ github.ref }}",
    ]);
  });
});
