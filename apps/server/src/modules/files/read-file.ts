import { FileId, PageId, type FileResponse } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import type { BlobRange } from "../../infra/blob/port.ts";
import type { Op } from "../workspaces/index.ts";
import { opAnySession, type AnySessionOp } from "./any-session-op.ts";
import type { FilesServiceDeps } from "./deps.ts";
import { servingHeaders, thumbHeaders } from "./disposition.ts";
import type { FileFacts } from "./facts.ts";
import { toMeta, type FileDownload } from "./meta.ts";
import { parseRange } from "./range.ts";
import { getFile, type FileRow } from "./repo.ts";
import { playableMime } from "./sniff.ts";
import { userOp } from "./user-op.ts";

const SIGNED_GET_SECONDS = 60;

/** Metadata of one file, for polling `processing` → `ready`. A session op: the caller pins an account. */
export function getMetaOp(deps: FilesServiceDeps, facts: FileFacts): Op<{ fileId: FileId }, FileResponse> {
  return userOp(
    "page.read",
    (ctx, input) => facts.ofFile(ctx, input.fileId),
    async (ctx, input) => {
      const row = await getFile(deps.db.orm, input.fileId);
      if (row === null || row.workspaceId !== ctx.workspaceId || row.status === "deleted") throw new AppError("NOT_FOUND");
      return { file: toMeta(row) };
    },
  );
}

/** A served file is `ready`, its origin page still exists in the file's workspace, and the key it serves from is set. */
async function loadServable(deps: FilesServiceDeps, fileId: FileId, which: "content" | "thumb") {
  const file = await getFile(deps.db.orm, fileId);
  if (file === null || file.status !== "ready") return null;
  const key = which === "thumb" ? file.thumbKey : file.storageKey;
  if (key === null) return null;
  const page = await deps.pages.getFacts(PageId.parse(file.pageId));
  if (page === null || page.workspaceId !== file.workspaceId) return null;
  return { workspaceId: page.workspaceId, teamId: page.teamId, data: { file, key } };
}

type Found = { file: FileRow; key: string };

async function download(deps: FilesServiceDeps, found: Found, headers: Record<string, string>): Promise<FileDownload> {
  const contentType = headers["Content-Type"] ?? "application/octet-stream";
  const url = await deps.blob.signedGetUrl(found.key, {
    expiresIn: SIGNED_GET_SECONDS,
    disposition: headers["Content-Disposition"] ?? "attachment",
    contentType,
  });
  // A plain-http store would be blocked by the CSP `img-src https:`, so it is streamed through us instead.
  if (url !== null && url.startsWith("https://")) return { kind: "redirect", url };
  return stream(deps, { key: found.key, headers });
}

type StreamInput = { key: string; headers: Record<string, string>; range?: BlobRange };

async function stream(deps: FilesServiceDeps, { key, headers, range }: StreamInput): Promise<FileDownload> {
  const blob = await deps.blob.get(key, range);
  if (blob === null) throw new AppError("NOT_FOUND");
  const status = range === undefined ? 200 : 206;
  return { kind: "stream", status, stream: blob.stream, size: blob.size, headers: { ...headers, "Content-Length": String(blob.size) } };
}

/**
 * Video and audio always come through us: a player keeps asking for ranges long after a signed URL expires, each one
 * is checked against the page again, and the page CSP needs no storage host.
 */
async function play(deps: FilesServiceDeps, { file, key }: Found, rangeHeader: string | undefined): Promise<FileDownload> {
  const headers = { ...servingHeaders(file), "Accept-Ranges": "bytes" };
  const range = parseRange(rangeHeader, file.size);
  if (range === "unsatisfiable") return { kind: "unsatisfiable", headers: { "Content-Range": `bytes */${file.size}` } };
  if (range === null) return stream(deps, { key, headers });
  const contentRange = `bytes ${range.start}-${range.end}/${file.size}`;
  return stream(deps, { key, headers: { ...headers, "Content-Range": contentRange }, range });
}

type ReadInput = { fileId: FileId; range?: string | undefined };

function readOp(deps: FilesServiceDeps, which: "content" | "thumb"): AnySessionOp<ReadInput, FileDownload> {
  return opAnySession(
    "page.read",
    { access: deps.access, load: (_ctx, input) => loadServable(deps, input.fileId, which) },
    async (_ctx, input, { target }) => {
      const { file, key } = target.data;
      if (which === "thumb") return download(deps, { file, key }, thumbHeaders(file));
      return playableMime(file.sniffedMime) === null
        ? download(deps, { file, key }, servingHeaders(file))
        : play(deps, { file, key }, input.range);
    },
  );
}

/**
 * Header-less download: any device session whose user may read the origin page gets the bytes; every
 * other case (unknown, not ready, page gone, no access) is the same 404. Images are always the stripped copy.
 */
export const readContentOp = (deps: FilesServiceDeps): AnySessionOp<ReadInput, FileDownload> => readOp(deps, "content");
export const readThumbOp = (deps: FilesServiceDeps): AnySessionOp<{ fileId: FileId }, FileDownload> => readOp(deps, "thumb");
