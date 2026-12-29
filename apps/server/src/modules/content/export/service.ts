import { Readable } from "node:stream";
import type { PageId, UserId } from "@tn/core/contracts";
import type { AccessFacts } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { measureFilesOfPages } from "../../files/index.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { getWorkspaceRow, listMemberIds, op, type Op, type WorkspaceAccess } from "../../workspaces/index.ts";
import { pagesWithBody } from "../docs/export/public.ts";
import { userOnly } from "../pages/op-support.ts";
import { descendantIds, listTeamRefs } from "../pages/repo.ts";
import { exportEntries, type EntriesDeps } from "./entries.ts";
import { placePages, type ExportPage, type ExportRoot } from "./layout.ts";
import { safeName } from "./names.ts";
import { listExportPages, type ExportScope } from "./repo.ts";
import { zipStream } from "./zip.ts";

/** `maxBytes` is for the uploads, whose size is known up front. */
export type ExportLimits = { maxPages: number; maxFiles: number; maxBytes: number };

const LIMITS: ExportLimits = { maxPages: 20_000, maxFiles: 20_000, maxBytes: 2 * 1024 ** 3 };
/** Room for the Markdown and CSV on top of the uploads: both together stay below the 4 GiB a ZIP can hold. */
const TEXT_BYTES = 1024 ** 3;
/** Windows unpacks into a folder named like the archive. */
const MAX_ARCHIVE_NAME = 44;

export type ExportServiceDeps = EntriesDeps & {
  access: WorkspaceAccess;
  pageFacts(ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts>;
  /** Stores the live (not yet saved) edits of these pages; unset where no collab server runs. */
  flushDocs?: (pageIds: readonly PageId[]) => Promise<void>;
  limits?: ExportLimits;
};

export type ExportArchive = { fileName: string; stream: Readable };

/**
 * Markdown exports as a ZIP, written while it is sent. Every refusal comes before the first byte, except for
 * files added in the last moments and text beyond `TEXT_BYTES`: those can still cut an export that grows past its limit.
 */
export function createExportService(deps: ExportServiceDeps) {
  return { page: pageOp(deps), workspace: workspaceOp(deps) };
}

export type ExportService = ReturnType<typeof createExportService>;

function pageOp(deps: ExportServiceDeps): Op<{ pageId: PageId }, ExportArchive> {
  return op("page.read", (ctx, input) => deps.pageFacts(ctx, input.pageId), userOnly(async (ctx, { pageId }) => {
    const { page } = await deps.pages.get(ctx, { pageId });
    if (page.trashedAt !== null) throw new AppError("PAGE_TRASHED");
    const pageIds = await descendantIds(scopedRead(deps.db.orm, ctx.workspaceId), pageId);
    const pages = await findPages(deps, ctx, { pageIds });
    // A database template is a page of its own but no part of any export.
    if (!pages.some((item) => item.id === pageId)) throw new AppError("NOT_FOUND");
    return archive(deps, ctx, { name: page.title, pages, roots: [{ folder: null, pageIds: [pageId] }] });
  }));
}

function workspaceOp(deps: ExportServiceDeps): Op<undefined, ExportArchive> {
  return op("workspace.read", (ctx) => deps.access.accessFacts(subjectOf(ctx)), userOnly(async (ctx) => {
    const teamIds = await deps.access.readablePageTeamIds(subjectOf(ctx));
    const [workspace, teams, pages] = await Promise.all([
      getWorkspaceRow(deps.db, ctx.workspaceId),
      listTeamRefs(scopedRead(deps.db.orm, ctx.workspaceId), teamIds),
      findPages(deps, ctx, { teamIds }),
    ]);
    const roots = teams.flatMap((team): ExportRoot[] => {
      const pageIds = pages.filter((page) => page.teamId === team.id && page.parentId === null).map((page) => page.id);
      return pageIds.length === 0 ? [] : [{ folder: team.kind === "personal" ? "Private" : team.name, pageIds }];
    });
    return archive(deps, ctx, { name: workspace?.name ?? "", pages, roots });
  }));
}

/** The pages to export, refused as a whole when they or their files are too much for one archive. */
async function findPages(deps: ExportServiceDeps, ctx: ServiceCtx, scope: ExportScope): Promise<ExportPage[]> {
  const { maxPages, maxFiles, maxBytes } = deps.limits ?? LIMITS;
  const read = scopedRead(deps.db.orm, ctx.workspaceId);
  // Also keeps the ids of a huge subtree out of the query's parameters.
  if ("pageIds" in scope && scope.pageIds.length > maxPages * 2) throw tooManyPages(maxPages);
  const pages = await listExportPages(read, scope, maxPages + 1);
  if (pages.length > maxPages) throw tooManyPages(maxPages);
  const pageIds = pages.map((page) => page.id);
  const files = await measureFilesOfPages(deps.db.orm, { workspaceId: ctx.workspaceId, pageIds });
  if (files.count > maxFiles || files.bytes > maxBytes) {
    throw new AppError("LIMIT_EXCEEDED", "The files are too large for one export. Export smaller parts instead.");
  }
  await deps.flushDocs?.(pageIds);
  const written = await pagesWithBody(read, pages.filter((page) => page.kind !== "page").map((page) => page.id));
  return pages.map((page) => ({ ...page, hasBody: written.has(page.id) }));
}

const tooManyPages = (max: number): AppError =>
  new AppError("LIMIT_EXCEEDED", `An export holds at most ${max.toLocaleString("en-US")} pages. Export smaller parts instead.`);

type Plan = { name: string; pages: readonly ExportPage[]; roots: readonly ExportRoot[] };

async function archive(deps: ExportServiceDeps, ctx: ServiceCtx, { name, pages, roots }: Plan): Promise<ExportArchive> {
  const people = await memberNames(deps, ctx);
  const entries = exportEntries(deps, ctx, { pages: placePages(pages, roots), people });
  const { maxBytes } = deps.limits ?? LIMITS;
  const stream = Readable.from(zipStream(entries, { modifiedAt: ctx.now, maxBytes: maxBytes + TEXT_BYTES }), { objectMode: false });
  return { fileName: `${safeName(name, { maxLength: MAX_ARCHIVE_NAME })}.zip`, stream };
}

async function memberNames(deps: ExportServiceDeps, ctx: ServiceCtx): Promise<ReadonlyMap<UserId, string>> {
  const read = scopedRead(deps.db.orm, ctx.workspaceId);
  const users = await getUsersByIds(read, await listMemberIds(read, ctx.workspaceId));
  return new Map(users.map((user) => [user.id, user.name]));
}
