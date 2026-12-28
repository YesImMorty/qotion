import { DOC_SCHEMA_VERSION, type UserId } from "@tn/core/contracts";

// Names are versioned by the `tn:v1:` prefix (team-notes-coding §5): a new layout takes a new prefix.

export const userDbName = (userId: UserId): string => `tn:v1:${userId}`;

/**
 * Name of the y-indexeddb database holding one page's local Yjs state. Each doc schema version has its own: an editor
 * deletes the blocks it does not know from the state it opens, so an old tab must not open a newer tab's.
 */
export const docName = (userId: UserId, pageId: string): string => `tn:v1:${userId}:${pageId}:s${DOC_SCHEMA_VERSION}`;

/** The doc schema version of a `docName`; names had none up to version 5. */
export const docNameVersion = (name: string): number => Number(/:s(\d+)$/.exec(name)?.[1] ?? 5);

const WORKSPACE_PATH = /^\/api\/v1\/workspaces\/([^/?#]+)(?:[/?#]|$)/;

/** The `:workspaceId` segment of `/api/v1/workspaces/<id>[/...]`; null for `/me`, `/me/prefs`, `/workspaces`. */
export function workspaceIdOfPath(path: string): string | null {
  return WORKSPACE_PATH.exec(path)?.[1] ?? null;
}
