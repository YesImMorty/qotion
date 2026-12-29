import { posix } from "node:path";
import type { FileId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { FilesService } from "../../files/index.ts";
import { FILES_DIR } from "./layout.ts";
import { createNameClaims, safeFileName } from "./names.ts";
import { orNull } from "./or-null.ts";
import type { ZipEntry } from "./zip.ts";

export type ExportFilesPort = Pick<FilesService, "getMeta" | "openContent">;

/** The uploaded files met while pages are written: each is stored once, whichever pages use it. */
export function createFileShelf(files: ExportFilesPort, ctx: ServiceCtx) {
  const claim = createNameClaims();
  const paths = new Map<FileId, string | null>();
  const waiting: { fileId: FileId; path: string }[] = [];
  /** Opened by its first read: opened any sooner, nothing would close it if the reader left in between. */
  async function* content(fileId: FileId): AsyncGenerator<Uint8Array> {
    yield* (await files.openContent(ctx, { fileId })).stream;
  }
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
    *take(): Generator<ZipEntry> {
      for (const { fileId, path } of waiting.splice(0)) yield { name: path, data: content(fileId) };
    },
  };
}

export type FileShelf = ReturnType<typeof createFileShelf>;
