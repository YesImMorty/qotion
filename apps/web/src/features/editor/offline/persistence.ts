import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { DocRow, getUserDb, isUserWiped, registerUserResource } from "../../../common/offline/db.ts";
import { docName } from "../../../common/offline/keys.ts";
import { setDocPending } from "../../../common/offline/pending.ts";
import { adoptOlderCopies } from "./olderCopies.ts";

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

  /** The last `setPending`, null before the first. */
  let latest: boolean | null = null;

  const whenLoaded = (async () => {
    await persistence.whenSynced;
    await adoptOlderCopies(persistence, { userId: input.userId, pageId: input.pageId, stopped: () => destroyed });
    if (destroyed) return;
    const pending = await registerDocRow(input, name, now);
    if (pending && latest === null) setDocPending(input.userId, input.pageId, true);
  })();

  // Flag writes run one by one on the shared connection. They wait for the load: until then the row may be all that
  // says an older copy holds unsent edits.
  let lastWrite: Promise<void> = whenLoaded.catch(() => undefined);
  const setPending = (pending: boolean): Promise<void> => {
    latest = pending;
    if (!isUserWiped(input.userId)) setDocPending(input.userId, input.pageId, pending);
    const write = lastWrite.then(async () => {
      if (destroyed) return;
      try {
        const db = await getUserDb(input.userId);
        if (destroyed) return;
        await db.put(
          "docs",
          { v: 1, docName: name, workspaceId: input.workspaceId, pending: latest ?? pending, updatedAt: now() },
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

/** Points the page's row at the current database, keeping its pending flag, which is returned. */
async function registerDocRow(input: AttachOfflinePersistenceInput, name: string, now: () => string): Promise<boolean> {
  const db = await getUserDb(input.userId);
  const existing = DocRow.safeParse(await db.get("docs", input.pageId));
  const pending = existing.success ? existing.data.pending : false;
  await db.put(
    "docs",
    { v: 1, docName: name, workspaceId: input.workspaceId, pending, updatedAt: now() },
    input.pageId,
  );
  return pending;
}
