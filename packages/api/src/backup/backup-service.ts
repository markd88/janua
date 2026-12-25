import { readdirSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, open, rm, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { AppError, BadRequestError, ConflictError } from "../common/error/app-error.js";
import { logFailure } from "../common/error/log-failure.js";
import type { BackupDao } from "./backup-dao.js";

const FOLDER_PREFIX = "janua-backup-";
const CHUNK_BYTES = 256 * 1024;

export interface Backup {
  fileName: string;
  sizeBytes: number;
  /** Read it to the end or cancel it. Until then, no other backup can be made. */
  content: ReadableStream<Uint8Array>;
}

export type BackupService = ReturnType<typeof createBackupService>;

/** `now` is the system's time unless a test sets it. */
export function createBackupService({
  backupDao,
  dataDir,
  now = () => new Date(),
}: {
  backupDao: BackupDao;
  dataDir: string;
  now?: () => Date;
}) {
  const temporaryDir = join(dataDir, "tmp");
  let isBusy = false;

  /** Makes the copy in a folder of its own, because SQLite can put a journal next to it. */
  async function copyAndOpen(signal: AbortSignal): Promise<Backup> {
    const fileName = `janua-backup-${formatTime(now())}.db`;
    let folder: string | undefined;
    let file: FileHandle | undefined;

    async function cleanUp(): Promise<void> {
      try {
        await file?.close();
        if (folder) await rm(folder, { recursive: true, force: true });
      } catch (error) {
        logFailure("backup.cleanup_failed", error);
      }
    }

    try {
      await mkdir(temporaryDir, { recursive: true });
      // Only this user can open the folder that mkdtemp makes. The file holds secrets.
      folder = await mkdtemp(join(temporaryDir, FOLDER_PREFIX));
      const path = join(folder, "janua.db");
      await backupDao.copyTo(path, signal);
      file = await open(path);
      const { size } = await file.stat();
      const content = streamFile(file, size, async () => {
        await cleanUp();
        isBusy = false;
      });
      return { fileName, sizeBytes: size, content };
    } catch (error) {
      await cleanUp();
      throw error;
    }
  }

  return {
    /**
     * Makes a copy of the database. Its temporary file is deleted once the content has been read or cancelled.
     * Throws ConflictError while another backup is being made or read.
     */
    async create(signal: AbortSignal): Promise<Backup> {
      if (isBusy) {
        throw new ConflictError("Another backup is being made or downloaded. Try again when it is done.");
      }
      isBusy = true;
      try {
        return await copyAndOpen(signal);
      } catch (error) {
        isBusy = false;
        // Nobody reads this answer. It only keeps the log from showing a failure of the server.
        if (signal.aborted) throw new BadRequestError("The request ended before the backup was made");
        // Not thrown as it is: the log would then have its message and stack, with paths of the server.
        logFailure("backup.failed", error);
        throw new AppError(
          500,
          "SERVER_ERROR",
          "The backup could not be made. Check that the server's disk has enough free space, then try again.",
        );
      }
    },

    /** Deletes the temporary files of a run that ended during a backup. Call it before the first backup. */
    removeLeftovers(): void {
      try {
        for (const name of readdirSync(temporaryDir)) {
          if (name.startsWith(FOLDER_PREFIX)) rmSync(join(temporaryDir, name), { recursive: true, force: true });
        }
      } catch (error) {
        // There is no such folder before the first backup.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") logFailure("backup.cleanup_failed", error);
      }
    },
  };
}

/** Calls `onEnd` once: when the file has been read, cannot be read, or nobody wants the rest. */
function streamFile(file: FileHandle, sizeBytes: number, onEnd: () => Promise<void>): ReadableStream<Uint8Array> {
  let remainingBytes = sizeBytes;
  let isCancelled = false;

  return new ReadableStream({
    async pull(controller) {
      try {
        const { bytesRead, buffer } = await file.read({ buffer: Buffer.alloc(Math.min(remainingBytes, CHUNK_BYTES)) });
        if (isCancelled) return;
        if (bytesRead === 0) throw new Error("The copy of the database is shorter than it was");
        remainingBytes -= bytesRead;
        if (remainingBytes > 0) return controller.enqueue(buffer.subarray(0, bytesRead));

        // Before the last piece is sent, so that whoever has the whole file can ask for the next one at once.
        await onEnd();
        if (isCancelled) return;
        controller.enqueue(buffer.subarray(0, bytesRead));
        controller.close();
      } catch (error) {
        if (isCancelled) return;
        logFailure("backup.send_failed", error);
        await onEnd();
        throw error;
      }
    },
    async cancel() {
      isCancelled = true;
      if (remainingBytes > 0) await onEnd();
    },
  });
}

/** As `YYYYMMDD-HHmmss`, in UTC. */
function formatTime(date: Date): string {
  const [day, time] = date.toISOString().split(/[T.]/);
  return `${day.replaceAll("-", "")}-${time.replaceAll(":", "")}`;
}
