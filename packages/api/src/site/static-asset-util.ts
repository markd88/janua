import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { getMimeType } from "hono/utils/mime";

type PackageName = "admin" | "widget";

export type BuildFile = {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
  /** The name holds a hash of the content, so a file with this name never changes. */
  isHashed: boolean;
};

// Vite is set to hexadecimal hashes, because a hash in its default format can look like a word: `admin-settings.js`.
const HASHED_NAME = /-[0-9a-f]{8}\.[a-z0-9]+$/;

// What the file system answers to a path it cannot serve. Anyone can ask for one, so it is not a server error.
const NOT_SERVABLE_CODES = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "ELOOP", "EACCES"]);

/** Reads the entry file of another package's build output, or of `overrideDir` when it has that file. */
export function readEntryFile(packageName: PackageName, entryFile: string, overrideDir?: string): string {
  return readFileSync(join(findBuildDir(packageName, entryFile, overrideDir), entryFile), "utf8");
}

/**
 * Reads a file of the Admin build. `urlPath` is the part of the URL after `/admin/`, still percent-encoded.
 * Returns undefined for anything but a regular file of a known type inside the build directory.
 */
export function readAdminFile(urlPath: string, overrideDir?: string): BuildFile | undefined {
  const relativePath = decodePath(urlPath);
  // A backslash separates folders on Windows only, so refuse it everywhere.
  if (!relativePath || /[\\\0]/.test(relativePath)) return undefined;
  const contentType = getMimeType(relativePath);
  if (!contentType) return undefined;

  const buildDir = realpathSync(findBuildDir("admin", "index.html", overrideDir));
  try {
    return readFileInside(buildDir, relativePath, contentType);
  } catch (error) {
    if (NOT_SERVABLE_CODES.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

function readFileInside(buildDir: string, relativePath: string, contentType: string): BuildFile | undefined {
  const path = join(buildDir, relativePath);
  // Checked before touching the disk, and again after following links.
  if (!isInside(buildDir, path) || !statSync(path, { throwIfNoEntry: false })?.isFile()) return undefined;
  const realPath = realpathSync(path);
  if (!isInside(buildDir, realPath)) return undefined;

  return { body: new Uint8Array(readFileSync(realPath)), contentType, isHashed: HASHED_NAME.test(relativePath) };
}

function findBuildDir(packageName: PackageName, entryFile: string, overrideDir: string | undefined): string {
  const candidates = [
    overrideDir,
    join(process.cwd(), `../${packageName}/dist`),
    join(process.cwd(), `packages/${packageName}/dist`),
  ];
  const buildDir = candidates.find((dir) => dir && existsSync(join(dir, entryFile)));
  if (!buildDir) throw new Error(`Missing ${packageName} asset ${entryFile}. Run pnpm build first.`);
  return buildDir;
}

function decodePath(urlPath: string): string | undefined {
  try {
    return decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
}

function isInside(dir: string, path: string): boolean {
  return path.startsWith(dir + sep);
}
