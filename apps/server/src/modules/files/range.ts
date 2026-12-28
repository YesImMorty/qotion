import type { BlobRange } from "../../infra/blob/port.ts";

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/i;

export type RangeRequest = BlobRange | "unsatisfiable" | null;

/**
 * The one byte range a `Range` header asks for. Null means "serve the whole file": no header, another unit, several
 * ranges or a malformed value, which RFC 9110 lets a server ignore.
 */
export function parseRange(header: string | undefined, size: number): RangeRequest {
  const match = SINGLE_RANGE.exec(header?.trim() ?? "");
  if (match === null) return null;
  const [, first = "", last = ""] = match;
  if (first === "") return last === "" ? null : lastBytes(Number(last), size);
  const start = Number(first);
  const end = last === "" ? Infinity : Number(last);
  if (end < start) return null;
  return start >= size ? "unsatisfiable" : { start, end: Math.min(end, size - 1) };
}

function lastBytes(count: number, size: number): RangeRequest {
  return count === 0 || size === 0 ? "unsatisfiable" : { start: Math.max(0, size - count), end: size - 1 };
}
