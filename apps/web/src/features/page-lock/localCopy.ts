import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { getUserDb, type DocRow } from "../../common/offline/db.ts";
import { docName } from "../../common/offline/keys.ts";
import { dropCopy, hasUnsentEdits } from "../../common/offline/lockedDocs.ts";
import { setDocPending } from "../../common/offline/pending.ts";
import type { LockRef } from "./api.ts";

type Of = Pick<LockRef, "userId" | "pageId">;

export interface LocalCopy {
  /** Whether it holds edits that never reached the server */
  hasUnsent(of: Of): Promise<boolean>;
  mergeInto(of: Of, doc: Y.Doc): Promise<void>;
  drop(of: Of): Promise<void>;
  /** Leaves the document for the normal editor, which sends it */
  keepAsUnsent(ref: LockRef, doc: Y.Doc): Promise<void>;
}

async function withCopy({ userId, pageId }: Of, doc: Y.Doc): Promise<void> {
  const persistence = new IndexeddbPersistence(docName(userId, pageId), doc);
  await persistence.whenSynced;
  await persistence.destroy();
}

export const localCopy: LocalCopy = {
  hasUnsent: ({ userId, pageId }) => hasUnsentEdits(userId, pageId),
  async mergeInto(of, doc) {
    const stored = new Y.Doc();
    await withCopy(of, stored);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(stored));
    stored.destroy();
  },
  drop: ({ userId, pageId }) => dropCopy(userId, pageId),
  async keepAsUnsent({ userId, pageId, workspaceId }, doc) {
    const row: DocRow = { v: 1, docName: docName(userId, pageId), workspaceId, pending: true, updatedAt: new Date().toISOString() };
    // Marked first: a tab that closes in between then sends too much, never too little
    await (await getUserDb(userId)).put("docs", row, pageId);
    await withCopy({ userId, pageId }, doc);
    setDocPending(userId, pageId, true);
  },
};
