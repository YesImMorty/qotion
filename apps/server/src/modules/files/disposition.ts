import { isRaster, playableMime } from "./sniff.ts";

const UNSAFE_IN_QUOTED = /[^ -~]|["\\%]/g;

/** Drops control characters (C0 and DEL): they have no place in a header value. */
const withoutControls = (name: string): string =>
  [...name].filter((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f).join("");

/** RFC 5987 `filename*` value: UTF-8, percent-encoded, with the characters `encodeURIComponent` leaves alone encoded too. */
function encodeRfc5987(name: string): string {
  return encodeURIComponent(withoutControls(name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const fallback = withoutControls(name).replace(UNSAFE_IN_QUOTED, "_");
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}

/**
 * Headers for serving a stored file. Only a *sniffed* raster image, video or audio is sent with its own type; the
 * declared type is never trusted. Just images are `inline`: a player ignores the disposition, and a video opened
 * directly is a download, as the sandbox would leave an empty player. The CSP sandbox and CORP keep a served file inert.
 */
export function servingHeaders(file: { name: string; sniffedMime: string | null }): Record<string, string> {
  const raster = isRaster(file.sniffedMime) ? file.sniffedMime : null;
  return {
    "Content-Type": raster ?? playableMime(file.sniffedMime) ?? "application/octet-stream",
    "Content-Disposition": contentDisposition(raster === null ? "attachment" : "inline", file.name),
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  };
}

/** Thumbnails are always our own webp output. */
export function thumbHeaders(file: { name: string }): Record<string, string> {
  return {
    ...servingHeaders({ name: file.name, sniffedMime: "image/webp" }),
    "Content-Disposition": contentDisposition("inline", `${file.name}.webp`),
  };
}
