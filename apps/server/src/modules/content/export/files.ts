import { posix } from "node:path";
import type { FileId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import type { FilesService } from "../../files/index.ts";
import { FILES_DIR } from "./layout.ts";
import { createNameClaims, safeFileName } from "./names.ts";
import type { ZipEntry } from "./zip.ts";

export type ExportFilesPort = Pick<FilesService, "getMeta" | "openContent">;

/** The uploaded files met while pages are written: each is stored once, whichever pages use it. */
export function createFileShelf(files: ExportFilesPort, ctx: ServiceCtx) {
  const claim = createNameClaims();
  const paths = new Map<FileId, string | null>();
  const waiting: { fileId: FileId; path: string }[] = [];
  return {
    /** Its path in the archive; null when the reader may not have it, or it is not ready. */
    async pathOf(fileId: FileId): Promise<string | null> {
      const known = paths.get(fileId);
      if (known !== undefined) return known;
      const meta = await orNull(files.getMeta(ctx, { fileId }));
      if (meta === null || meta.file.status !== "ready") {
        paths.set(fileId, null);
        return null;
      }
      const { stem, extension } = safeFileName(meta.file.name);
      const path = posix.join(FILES_DIR, `${claim(stem, [extension])}${extension}`);
      paths.set(fileId, path);
      waiting.push({ fileId, path });
      return path;
    },
    /** The files named since the last call. */
    async *take(): AsyncGenerator<ZipEntry> {
      for (const { fileId, path } of waiting.splice(0)) {
        const opened = await orNull(files.openContent(ctx, { fileId }));
        if (opened !== null) yield { name: path, data: opened.stream };
      }
    },
  };
}

export type FileShelf = ReturnType<typeof createFileShelf>;

/** Null for what the reader cannot see, or what went away since the export began. */
export async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof AppError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) return null;
    throw err;
  }
}
