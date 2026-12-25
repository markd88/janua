import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

const REPO = join(import.meta.dirname, "../..");
const LATEST = "ghcr.io/markd88/janua:latest";

const FAKES = {
  docker: `echo "$*" >> "$FAKE_LOG"
case "$*" in
  "pull "*) [[ "$FAKE_PULL" == ok ]] || { echo "Error response from daemon: denied" >&2; exit 1; } ;;
  "image inspect "*) [[ "$FAKE_HAS_IMAGE" == true ]] ;;
  "info --format"*) echo 8589934592 ;;
  *"exec -T app node"*) echo "0.2.0" ;;
esac`,
  // No request leaves the test, also not to a Janua that runs on this machine.
  curl: "printf 200",
  git: "exit 1",
  sleep: "exit 0",
};

type Options = { args?: string[]; dotEnv?: string; canPull?: boolean; hasImage?: boolean; shellVersion?: string };

/** Runs a copy of the script in a folder of its own and presses Enter at each question. */
function runQuickstart({ args = [], dotEnv, canPull = true, hasImage = false, shellVersion }: Options = {}) {
  const folder = mkdtempSync(join(tmpdir(), "janua-quickstart-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ["scripts", "bin"]) mkdirSync(join(folder, name));
  for (const name of ["scripts/quickstart.sh", "package.json", "docker-compose.yml", ".env.example"]) {
    copyFileSync(join(REPO, name), join(folder, name));
  }
  if (dotEnv) writeFileSync(join(folder, ".env"), dotEnv);
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(folder, "bin", name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(folder, "bin", name), 0o755);
  }
  const log = join(folder, "docker.log");
  const { status, stdout, stderr } = spawnSync("bash", [join(folder, "scripts/quickstart.sh"), ...args], {
    encoding: "utf8",
    input: "\n".repeat(40),
    // Nothing of this machine's own settings, such as an exported JANUA_VERSION.
    env: {
      PATH: `${join(folder, "bin")}${delimiter}${process.env.PATH}`,
      HOME: folder,
      TMPDIR: folder,
      FAKE_LOG: log,
      FAKE_PULL: canPull ? "ok" : "fail",
      FAKE_HAS_IMAGE: String(hasImage),
      ...(shellVersion === undefined ? {} : { JANUA_VERSION: shellVersion }),
    },
  });
  const commands = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return {
    status,
    output: stdout + stderr,
    pulls: commands.filter((command) => command.startsWith("pull ")),
    starts: commands.filter((command) => command.includes(" up ")),
  };
}

const UP = "compose --profile ollama up -d";

describe("scripts/quickstart.sh", () => {
  it("starts the published image, and says which version that is", () => {
    const { status, pulls, starts, output } = runQuickstart();

    expect(status).toBe(0);
    expect(pulls).toEqual([`pull ${LATEST}`]);
    expect(starts).toEqual([`${UP} --no-build`]);
    expect(output).toContain("Version: 0.2.0");
  });

  it("builds from source when the image cannot be pulled", () => {
    const { status, starts, output } = runQuickstart({ canPull: false });

    expect(status).toBe(0);
    expect(starts).toEqual([`${UP} --build`]);
    expect(output.split("\n").filter((line) => line.includes("Could not pull"))).toEqual([
      expect.stringMatching(
        /Could not pull ghcr\.io\/markd88\/janua:latest \(.*denied\)\. Building Janua from the source/,
      ),
    ]);
  });

  it("builds from source without a pull when asked to", () => {
    const { status, pulls, starts } = runQuickstart({ args: ["--build"] });

    expect(status).toBe(0);
    expect(pulls).toEqual([]);
    expect(starts).toEqual([`${UP} --build`]);
  });

  it("pulls the version that .env pins, and keeps the pin", () => {
    const { pulls, starts } = runQuickstart({ dotEnv: "JANUA_VERSION=0.2.0\n" });

    expect(pulls).toEqual(["pull ghcr.io/markd88/janua:0.2.0"]);
    expect(starts).toEqual([`${UP} --no-build`]);
  });

  it.each([
    ["0.3.0", "0.3.0"],
    ["", "latest"],
  ])("prefers the version %j of the shell to that of .env, as Compose does", (shellVersion, pulled) => {
    const { pulls } = runQuickstart({ dotEnv: "JANUA_VERSION=0.2.0\n", shellVersion });

    expect(pulls).toEqual([`pull ghcr.io/markd88/janua:${pulled}`]);
  });

  it("does not build another version in place of a pinned one", () => {
    const { status, starts, output } = runQuickstart({ dotEnv: "JANUA_VERSION=v0.2.0\n", canPull: false });

    expect(status).toBe(1);
    expect(starts).toEqual([]);
    expect(output).toContain("JANUA_VERSION");
  });

  it("starts a pinned version that is on the machine when it cannot be pulled", () => {
    const { status, starts } = runQuickstart({ dotEnv: "JANUA_VERSION=0.2.0\n", canPull: false, hasImage: true });

    expect(status).toBe(0);
    expect(starts).toEqual([`${UP} --no-build`]);
  });

  it("tells what to do about a pinned version that cannot be pulled, and why it could not", () => {
    const { output } = runQuickstart({ dotEnv: 'JANUA_VERSION="9.9.9" # the one we tested\n', canPull: false });

    expect(output).toContain("Could not pull ghcr.io/markd88/janua:9.9.9 (denied)");
    expect(output).toContain("without a v");
  });

  it("refuses an option that it does not know", () => {
    const { status, output } = runQuickstart({ args: ["--biuld"] });

    expect(status).toBe(1);
    expect(output).toContain("--build");
  });

  it("names the same image as docker-compose.yml", () => {
    const compose = readFileSync(join(REPO, "docker-compose.yml"), "utf8");

    expect(compose).toContain("image: ghcr.io/markd88/janua:${JANUA_VERSION:-latest}");
    expect(compose).toContain("build: .");
  });
});
