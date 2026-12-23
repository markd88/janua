import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Reads a file from another package's build output, or from `overrideDir` when it has the file. */
export function readAsset(packageName: "admin" | "widget", fileName: string, overrideDir?: string): string {
  const candidates = [
    overrideDir ? join(overrideDir, fileName) : "",
    join(process.cwd(), `../${packageName}/dist`, fileName),
    join(process.cwd(), `packages/${packageName}/dist`, fileName),
  ].filter(Boolean);

  const asset = candidates.find((candidate) => existsSync(candidate));
  if (!asset) {
    throw new Error(`Missing ${packageName} asset ${fileName}. Run pnpm build first.`);
  }
  return readFileSync(asset, "utf8");
}
