import { readFileSync } from "node:fs";

/** The version of Janua. Its only home is the `package.json` of this package. */
export function readVersion(): string {
  // The same path from src/ and from dist/.
  const file = new URL("../../../package.json", import.meta.url);
  const { version } = JSON.parse(readFileSync(file, "utf8")) as { version: string };
  return version;
}
