import { and, eq, gt, inArray, sql } from "drizzle-orm";
import * as Y from "yjs";
import { DOC_FRAGMENT, PageId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../../db/scoped.ts";
import { seedDocState } from "../seed.ts";
import { pageDocs } from "../tables.ts";

const CHUNK = 50;
const EMPTY_NODES: ReadonlySet<string> = new Set(["blockGroup", "blockContainer", "paragraph"]);

/** Of `pageIds`, the pages with something written on them. Read from the bodies: derived data can lag behind. */
export async function pagesWithBody(s: ScopedRead, pageIds: readonly PageId[]): Promise<Set<PageId>> {
  const out = new Set<PageId>();
  for (let i = 0; i < pageIds.length; i += CHUNK) {
    const rows = await s.orm
      .select({ pageId: pageDocs.pageId, ydoc: pageDocs.ydoc })
      .from(pageDocs)
      .where(
        and(
          eq(pageDocs.workspaceId, s.workspaceId),
          inArray(pageDocs.pageId, pageIds.slice(i, i + CHUNK)),
          // A body never typed into is still the seed, so it need not be loaded.
          gt(sql`octet_length(${pageDocs.ydoc})`, seedDocState().length),
        ),
      );
    for (const row of rows) if (hasContent(row.ydoc)) out.add(PageId.parse(row.pageId));
  }
  return out;
}

function hasContent(state: Uint8Array): boolean {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const stack = doc.getXmlFragment(DOC_FRAGMENT).toArray();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node instanceof Y.XmlText) {
      if (node.length > 0) return true;
    } else if (node instanceof Y.XmlElement) {
      if (!EMPTY_NODES.has(node.nodeName)) return true;
      stack.push(...node.toArray());
    }
  }
  return false;
}
