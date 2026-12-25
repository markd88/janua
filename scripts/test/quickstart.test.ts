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
  "pull "*)
    # What Ctrl-C does: the script gets the signal too, and docker ends by itself with an ordinary failure.
    [[ "$FAKE_PULL" != interrupted ]] || kill -INT "$PPID"
    [[ "$FAKE_PULL" == ok ]] || { echo "Error response from daemon: denied" >&2; exit 1; }
    ;;
  "image inspect "*)
    [[ "$FAKE_IMAGE" != none ]] || exit 1
    echo "NODE_ENV=production"
    echo "JANUA_RELEASE=$([[ "$FAKE_IMAGE" != release ]] || echo true)"
    ;;
  "compose "*" config")
    [[ -z "\${FAKE_REAL_DOCKER:-}" ]] || HOME="$FAKE_REAL_HOME" exec "$FAKE_REAL_DOCKER" "$@"
    version="\${JANUA_VERSION-$(sed -n 's/^JANUA_VERSION=//p' .env)}"
    file=docker-compose.yml
    [[ "$*" != *" -f - "* ]] || file=/dev/stdin
    sed "s/[$]{JANUA_VERSION[^}]*}/\${version:-latest}/" "$file"
    ;;
  "info --format"*) echo 8589934592 ;;
  *"exec -T app node"*) echo "0.2.0" ;;
esac`,
  // No request leaves the test, also not to a Janua that runs on this machine.
  curl: "printf 200",
  git: "exit 1",
  sleep: "exit 0",
};

// Reading a Compose file needs neither the daemon nor the network.
const hasCompose = spawnSync("docker", ["compose", "version"]).status === 0;
const realDocker = hasCompose ? spawnSync("which", ["docker"], { encoding: "utf8" }).stdout.trim() : "";

type Options = {
  args?: string[];
  dotEnv?: string;
  pull?: "ok" | "fail" | "interrupted";
  /** The image on the machine that has the name of the one asked for. */
  image?: "none" | "release" | "built from source";
  shellVersion?: string;
  /** Lets the real Docker Compose read `.env`. The rest of `docker` stays fake. */
  realConfig?: boolean;
  composeFile?: (text: string) => string;
};

/** Runs a copy of the script in a folder of its own and presses Enter at each question. */
function runQuickstart({
  args = [],
  dotEnv,
  pull = "ok",
  image = "none",
  shellVersion,
  realConfig = false,
  composeFile = (text) => text,
}: Options = {}) {
  const folder = mkdtempSync(join(tmpdir(), "janua-quickstart-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ["scripts", "bin"]) mkdirSync(join(folder, name));
  for (const name of ["scripts/quickstart.sh", "package.json", "docker-compose.yml", ".env.example"]) {
    copyFileSync(join(REPO, name), join(folder, name));
  }
  const composePath = join(folder, "docker-compose.yml");
  writeFileSync(composePath, composeFile(readFileSync(composePath, "utf8")));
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
      FAKE_PULL: pull,
      FAKE_IMAGE: image,
      ...(realConfig ? { FAKE_REAL_DOCKER: realDocker, FAKE_REAL_HOME: process.env.HOME } : {}),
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
    const { status, starts, output } = runQuickstart({ pull: "fail" });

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
    const { status, starts, output } = runQuickstart({ dotEnv: "JANUA_VERSION=v0.2.0\n", pull: "fail" });

    expect(status).toBe(1);
    expect(starts).toEqual([]);
    expect(output).toContain("JANUA_VERSION");
  });

  it("starts a pinned version that is on the machine when it cannot be pulled", () => {
    const { status, starts } = runQuickstart({ dotEnv: "JANUA_VERSION=0.2.0\n", pull: "fail", image: "release" });

    expect(status).toBe(0);
    expect(starts).toEqual([`${UP} --no-build`]);
  });

  it("tells what to do about a pinned version that cannot be pulled, and why it could not", () => {
    const { output } = runQuickstart({
      dotEnv: 'JANUA_VERSION="9.9.9" # the one we tested\n',
      pull: "fail",
      realConfig: hasCompose,
    });

    expect(output).toContain("Could not pull ghcr.io/markd88/janua:9.9.9 (denied)");
    expect(output).toContain("without a v");
  });

  it("does not start a build in place of a pinned version, although it has that name", () => {
    const { status, starts, output } = runQuickstart({
      dotEnv: "JANUA_VERSION=0.2.0\n",
      pull: "fail",
      image: "built from source",
    });

    expect(status).toBe(1);
    expect(starts).toEqual([]);
    expect(output).toContain("was built from source");
  });

  it("refuses to build under the name of a pinned version, and says what to do", () => {
    const { status, pulls, starts, output } = runQuickstart({ args: ["--build"], dotEnv: "JANUA_VERSION=0.2.0\n" });

    expect(status).toBe(1);
    expect([...pulls, ...starts]).toEqual([]);
    expect(output).toMatch(/ERROR:.*JANUA_VERSION.*0\.2\.0.*Remove JANUA_VERSION/);
  });

  it("starts the release that is on the machine when the latest one cannot be pulled", () => {
    const { status, starts, output } = runQuickstart({ pull: "fail", image: "release" });

    expect(status).toBe(0);
    expect(starts).toEqual([`${UP} --no-build`]);
    expect(output).toContain("Starting the release that is on this machine");
  });

  it("builds again when only an earlier build is on the machine", () => {
    const { starts } = runQuickstart({ pull: "fail", image: "built from source" });

    expect(starts).toEqual([`${UP} --build`]);
  });

  it("stops on Ctrl-C during the pull, and builds nothing", () => {
    const { status, starts } = runQuickstart({ pull: "interrupted" });

    expect(status).toBe(130);
    expect(starts).toEqual([]);
  });

  it("stops when docker-compose.yml names another image than the script pulls", () => {
    const { status, pulls, starts, output } = runQuickstart({
      composeFile: (text) => text.replace("ghcr.io/markd88/janua", "ghcr.io/fork/janua"),
    });

    expect(status).toBe(1);
    expect([...pulls, ...starts]).toEqual([]);
    expect(output).toContain("IMAGE_NAME");
    expect(output).toContain("docker-compose.override.yml");
  });

  const withAnotherImage = (text: string) => text.replace("ghcr.io/markd88/janua", "ghcr.io/fork/janua");

  it("builds under another name when asked to, but still not in place of a pinned version", () => {
    const build = runQuickstart({ args: ["--build"], composeFile: withAnotherImage });
    const pinned = runQuickstart({
      args: ["--build"],
      composeFile: withAnotherImage,
      dotEnv: "JANUA_VERSION=0.2.0\n",
    });

    expect(build).toMatchObject({ status: 0, pulls: [], starts: [`${UP} --build`] });
    expect(pinned).toMatchObject({ status: 1, pulls: [], starts: [] });
    expect(pinned.output).toMatch(/ERROR:.*Remove JANUA_VERSION/);
  });

  it("takes the version of the first service when several use the image", () => {
    const { status, output } = runQuickstart({
      dotEnv: "JANUA_VERSION=0.2.0\n",
      composeFile: (text) =>
        text.replace("\nvolumes:\n", "\n  second:\n    image: ghcr.io/markd88/janua:0.2.0\n\nvolumes:\n"),
    });

    expect(status).toBe(0);
    expect(output).toContain("This pulls ghcr.io/markd88/janua:0.2.0 and runs");
  });

  it("refuses an option that it does not know", () => {
    const { status, output } = runQuickstart({ args: ["--biuld"] });

    expect(status).toBe(1);
    expect(output).toContain("--build");
  });

  describe.skipIf(!hasCompose)("reads JANUA_VERSION as Docker Compose does", () => {
    it.each([
      ["JANUA_VERSION = 0.2.0", "0.2.0"],
      ["export JANUA_VERSION=0.2.0", "0.2.0"],
      ["  JANUA_VERSION: '0.2.0' # tested", "0.2.0"],
      ["JANUA_VERSION=0.1.0\nJANUA_VERSION=0.2.0", "0.2.0"],
      ["TESTED=0.2.0\nJANUA_VERSION=${TESTED}", "0.2.0"],
      ["JANUA_VERSION=", "latest"],
      ["# JANUA_VERSION=0.2.0", "latest"],
    ])("%j", (line, version) => {
      const { pulls } = runQuickstart({ dotEnv: `${line}\n`, realConfig: true });

      expect(pulls).toEqual([`pull ghcr.io/markd88/janua:${version}`]);
    });

    it.each(["JANUA_VERSION 0.2.0", 'JANUA_VERSION="0.2.0'])("stops on a line that cannot be read: %s", (line) => {
      const { status, pulls, starts, output } = runQuickstart({ dotEnv: `${line}\n`, realConfig: true });

      expect(status).toBe(1);
      expect([...pulls, ...starts]).toEqual([]);
      expect(output).toMatch(/ERROR: Docker Compose cannot read .*\.env.*line \d+/);
    });

    it.each([
      ["JANUA_ADMIN_PASSWORD='it's-SECRET'", /near line 1\b/],
      ['OPENAI_API_KEY="sk-SECRETVALUE', /near line \d/],
      ["JANUA_ADMIN_PASSWORD=pa${SECRET", /cannot read .*\.env/],
    ])("does not repeat the secret in a line that cannot be read: %s", (line, where) => {
      const { status, starts, output } = runQuickstart({ dotEnv: `${line}\n`, realConfig: true });

      expect(status).toBe(1);
      expect(starts).toEqual([]);
      expect(output).not.toContain("SECRET");
      expect(output).toMatch(where);
      expect(output).toContain("docker compose config --quiet");
    });
  });

  it("names the same image as docker-compose.yml", () => {
    const compose = readFileSync(join(REPO, "docker-compose.yml"), "utf8");

    expect(compose).toContain("image: ghcr.io/markd88/janua:${JANUA_VERSION:-latest}");
    expect(compose).toContain("build: .");
  });
});
