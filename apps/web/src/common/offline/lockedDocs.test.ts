import "fake-indexeddb/auto";
import { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, expect, it } from "vitest";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { closeUserResources, getUserDb } from "./db.ts";
import { docName, userDbName } from "./keys.ts";
import { dropLockedCopies } from "./lockedDocs.ts";

const userId = UserId.parse("01950000-0000-7000-8000-0000000000b1");
const workspaceId = WorkspaceId.parse("01950000-0000-7000-8000-000000000001");
const pageIds = [1, 2, 3].map((n) => PageId.parse(`01950000-0000-7000-8000-00000000010${n}`));

afterEach(() => closeUserResources(userId));

async function keep(pageId: PageId, pending: boolean): Promise<void> {
  const doc = new Y.Doc();
  doc.getText("t").insert(0, "readable");
  const persistence = new IndexeddbPersistence(docName(userId, pageId), doc);
  await persistence.whenSynced;
  await persistence.destroy();
  const row = { v: 1 as const, docName: docName(userId, pageId), workspaceId, pending, updatedAt: "2026-12-09T10:00:00.000Z" };
  await (await getUserDb(userId)).put("docs", row, pageId);
}

it("deletes the copies of locked pages, but not one with unsent edits or of another page", async () => {
  const [sent, unsent, open] = pageIds;
  if (sent === undefined || unsent === undefined || open === undefined) throw new Error("three pages expected");
  await keep(sent, false);
  await keep(unsent, true);
  await keep(open, false);
  await dropLockedCopies(userId, [sent, unsent]);
  const left = (await indexedDB.databases()).map(({ name }) => name).filter((name) => name?.startsWith(`${userDbName(userId)}:`));
  expect(left.sort()).toEqual([docName(userId, unsent), docName(userId, open)].sort());
  expect(await (await getUserDb(userId)).getAllKeys("docs")).toEqual([unsent, open]);
});
