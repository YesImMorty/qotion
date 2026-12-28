import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { PageId, TeamId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../db/scoped.ts";
import { collections, pages } from "../pages/tables.ts";
import type { ExportPage } from "./layout.ts";

export type ExportScope = { teamIds: readonly TeamId[] } | { pageIds: readonly PageId[] };

/** The live pages, databases and rows of `scope` in sidebar order, at most `limit`; no templates, nothing trashed. */
export async function listExportPages(s: ScopedRead, scope: ExportScope, limit: number): Promise<Omit<ExportPage, "hasBody">[]> {
  const rows = await s.orm
    .select({
      id: pages.id,
      parentPageId: pages.parentPageId,
      databaseId: pages.collectionId,
      teamId: pages.teamId,
      title: pages.title,
      collectionId: collections.id,
    })
    .from(pages)
    .leftJoin(collections, and(eq(collections.workspaceId, pages.workspaceId), eq(collections.id, pages.id)))
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        "teamIds" in scope ? inArray(pages.teamId, [...scope.teamIds]) : inArray(pages.id, [...scope.pageIds]),
        isNull(pages.trashedAt),
        ne(pages.parentType, "template"),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id))
    .limit(limit);
  return rows.map((row) => {
    const parentId = row.parentPageId ?? row.databaseId;
    return {
      id: PageId.parse(row.id),
      parentId: parentId === null ? null : PageId.parse(parentId),
      teamId: TeamId.parse(row.teamId),
      title: row.title,
      kind: row.databaseId !== null ? "row" : row.collectionId !== null ? "database" : "page",
    };
  });
}
