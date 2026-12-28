import { posix } from "node:path";
import type { PageId, TeamId } from "@tn/core/contracts";
import { createNameClaims, safeName, type ClaimName } from "./names.ts";

export const FILES_DIR = "files";
/** Below this a folder's pages stay next to it: longer paths cannot be unpacked on macOS. */
const MAX_DIR_BYTES = 600;

export type ExportPage = {
  id: PageId;
  /** The page or database it sits in; null at the top of a teamspace. */
  parentId: PageId | null;
  teamId: TeamId;
  title: string;
  kind: "page" | "database" | "row";
  hasBody: boolean;
};

export type PlacedPage = ExportPage & {
  markdownPath: string | null;
  csvPath: string | null;
  /** What a link to the page opens: a row without a body is found in its database. */
  linkPath: string | null;
};

export type ExportRoot = { folder: string | null; pageIds: readonly PageId[] };

/** Gives every page reachable from `roots` its place in the archive, parents before children. */
export function placePages(pages: readonly ExportPage[], roots: readonly ExportRoot[]): PlacedPage[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const children = childrenOf(pages);
  const claims = new Map<string, ClaimName>([["", createNameClaims([FILES_DIR])]]);
  const claimsIn = (dir: string): ClaimName => {
    const known = claims.get(dir) ?? createNameClaims();
    claims.set(dir, known);
    return known;
  };
  const out: PlacedPage[] = [];
  type Step = { page: ExportPage; dir: string; parentLink: string | null };
  const stack: Step[] = roots
    .flatMap(({ folder, pageIds }) => {
      const dir = folder === null ? "" : claimsIn("")(safeName(folder), [""]);
      return pageIds.flatMap((id) => byId.get(id) ?? []).map((page) => ({ page, dir, parentLink: null }));
    })
    .reverse();
  for (let step = stack.pop(); step !== undefined; step = stack.pop()) {
    const { page, dir, parentLink } = step;
    const inside = children.get(page.id) ?? [];
    const onlyInCsv = page.kind === "row" && !page.hasBody && inside.length === 0;
    const base = onlyInCsv ? null : posix.join(dir, claimsIn(dir)(safeName(page.title), ["", ".md", ".csv"]));
    const item = withPaths(page, base, parentLink);
    out.push(item);
    const childDir = base === null || Buffer.byteLength(base) > MAX_DIR_BYTES ? dir : base;
    stack.push(...inside.map((child) => ({ page: child, dir: childDir, parentLink: item.linkPath })).reverse());
  }
  return out;
}

function childrenOf(pages: readonly ExportPage[]): Map<PageId, ExportPage[]> {
  const out = new Map<PageId, ExportPage[]>();
  for (const page of pages) {
    if (page.parentId === null) continue;
    const siblings = out.get(page.parentId);
    if (siblings === undefined) out.set(page.parentId, [page]);
    else siblings.push(page);
  }
  return out;
}

function withPaths(page: ExportPage, base: string | null, parentLink: string | null): PlacedPage {
  const markdownPath = base !== null && (page.kind === "page" || page.hasBody) ? `${base}.md` : null;
  const csvPath = base !== null && page.kind === "database" ? `${base}.csv` : null;
  return { ...page, markdownPath, csvPath, linkPath: csvPath ?? markdownPath ?? parentLink };
}

/** The link from one file of the archive to another; letters of any alphabet stay readable. */
export function relativeLink(from: string, to: string): string {
  return posix.relative(posix.dirname(from), to).replace(/[\s"#%()*<>?[\\\]^`{|}]/g, percentEncode);
}

function percentEncode(char: string): string {
  const encoded = encodeURIComponent(char);
  return encoded === char ? `%${char.charCodeAt(0).toString(16).toUpperCase()}` : encoded;
}
