import { posix } from "node:path";
import type { PageId, TeamId } from "@tn/core/contracts";
import { createNameClaims, safeName, type ClaimName } from "./names.ts";

export const FILES_DIR = "files";
/** Windows allows 259 with the folder it is unpacked into, which leaves that folder 89. */
const MAX_PATH = 170;
const MAX_DIR = 110;
const MAX_TEAM = 40;
/** With less room than this for its name a page gets no folder: its subpages go next to it. */
const MIN_FOLDER_ROOM = 40;
/** A slash, a number such as " 20000", an extension and the "_" of a reserved name. */
const NAME_EXTRAS = 12;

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
      const dir = folder === null ? "" : claimsIn("")(safeName(folder, { maxLength: MAX_TEAM }), [""]);
      return pageIds.flatMap((id) => byId.get(id) ?? []).map((page) => ({ page, dir, parentLink: null }));
    })
    .reverse();
  for (let step = stack.pop(); step !== undefined; step = stack.pop()) {
    const { page, dir, parentLink } = step;
    const inside = children.get(page.id) ?? [];
    const onlyInCsv = page.kind === "row" && !page.hasBody && inside.length === 0;
    const nests = inside.length > 0 && MAX_DIR - dir.length >= MIN_FOLDER_ROOM;
    const maxLength = (nests ? MAX_DIR : MAX_PATH) - dir.length - NAME_EXTRAS;
    const base = onlyInCsv ? null : posix.join(dir, claimsIn(dir)(safeName(page.title, { maxLength }), ["", ".md", ".csv"]));
    const item = withPaths(page, base, parentLink);
    out.push(item);
    const childDir = base !== null && nests ? base : dir;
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
