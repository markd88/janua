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
});
