import { DOC_SCHEMA_VERSION, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { IndexeddbPersistence, storeState } from "y-indexeddb";
import * as Y from "yjs";
import { DocRow, getUserDb, isUserWiped, registerUserResource } from "../../../common/offline/db.ts";
import { docName, docNameVersion } from "../../../common/offline/keys.ts";
import { setDocPending } from "../../../common/offline/pending.ts";

export interface AttachOfflinePersistenceInput {
  userId: UserId;
  workspaceId: WorkspaceId;
  pageId: string;
  now?: () => string;
}

export interface OfflinePersistence {
  docName: string;
  whenLoaded: Promise<void>;
  hasLocalState: () => boolean;
  setPending: (pending: boolean) => Promise<void>;
  destroy: () => Promise<void>;
}

const defaultNow = (): string => new Date().toISOString();

async function registerDocRow(
  input: AttachOfflinePersistenceInput,
  name: string,
  now: () => string,
): Promise<void> {
  const db = await getUserDb(input.userId);
  const existing = DocRow.safeParse(await db.get("docs", input.pageId));
  const pending = existing.success ? existing.data.pending : false;
  await db.put(
    "docs",
    { v: 1, docName: name, workspaceId: input.workspaceId, pending, updatedAt: now() },
    input.pageId,
  );
  if (pending) setDocPending(input.userId, input.pageId, true);
}

/**
 * Moves what an older editor kept in its own database (`from`) into `current`, unsent edits included. The database is
 * emptied, not deleted: a tab still running that editor may hold it open.
 */
export async function adoptOlderState(current: IndexeddbPersistence, from: string): Promise<void> {
  if (docNameVersion(from) >= DOC_SCHEMA_VERSION) return;
  const doc = new Y.Doc();
  const older = new IndexeddbPersistence(from, doc);
  await older.whenSynced;
  Y.applyUpdate(current.doc, Y.encodeStateAsUpdate(doc));
  await storeState(current, false);
  older.db?.transaction("updates", "readwrite").objectStore("updates").clear();
  await older.destroy();
  doc.destroy();
}

/**
 * Attaches y-indexeddb persistence to a Y.Doc for one page, records it in the user's `docs` registry,
 * and registers its cleanup with `registerUserResource` so a wipe can close it before deleting IndexedDB.
 */
export function attachOfflinePersistence(
  ydoc: Y.Doc,
  input: AttachOfflinePersistenceInput,
): OfflinePersistence {
  const name = docName(input.userId, input.pageId);
  const now = input.now ?? defaultNow;
  const persistence = new IndexeddbPersistence(name, ydoc);
  let destroyed = false;
  let destroyPromise: Promise<void> | null = null;

  const whenLoaded = (async () => {
    await persistence.whenSynced;
    if (destroyed) return;
    const row = DocRow.safeParse(await (await getUserDb(input.userId)).get("docs", input.pageId));
    if (destroyed) return;
    if (row.success) await adoptOlderState(persistence, row.data.docName);
    if (destroyed) return;
    await registerDocRow(input, name, now);
  })();

  // Writes of one doc's pending flag run in call order on the shared connection, so the last call wins.
  let lastWrite: Promise<void> = Promise.resolve();
  const setPending = (pending: boolean): Promise<void> => {
    if (!isUserWiped(input.userId)) setDocPending(input.userId, input.pageId, pending);
    const write = lastWrite.then(async () => {
      if (destroyed) return;
      try {
        const db = await getUserDb(input.userId);
        if (destroyed) return;
        await db.put(
          "docs",
          { v: 1, docName: name, workspaceId: input.workspaceId, pending, updatedAt: now() },
          input.pageId,
        );
      } catch {
        // The user's database is closed or wiped (sign-out): there is nothing left to mark.
      }
    });
    lastWrite = write;
    return write;
  };

  let unregister = (): void => {};
  const destroy = (): Promise<void> => {
    if (destroyPromise !== null) return destroyPromise;
    destroyed = true;
    unregister();
    destroyPromise = persistence.destroy();
    return destroyPromise;
  };
  unregister = registerUserResource(input.userId, destroy);

  return {
    docName: name,
    whenLoaded,
    hasLocalState: () => Y.encodeStateVector(ydoc).byteLength > 1 || ydoc.store.clients.size > 0,
    setPending,
    destroy,
  };
}
