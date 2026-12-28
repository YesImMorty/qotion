import * as Y from "yjs";
import { FileId, type PageId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedPageDoc } from "../../../../test/harness/content.ts";
import type { Db } from "../../../db/client.ts";
import { newId } from "../../../ids.ts";
import type { BlobStore } from "../../../infra/blob/port.ts";
import { fileRefs, files } from "../../files/tables.ts";
import { createTestFiles } from "../../files/test-helpers.ts";
import { createTestCollections } from "../collections/test-helpers.ts";
import { blocksToYDoc, type ServerPartialBlock } from "../docs/blocks/convert.ts";
import { createPagesPort } from "../pages/access.ts";
import { createOpSupport } from "../pages/op-support.ts";
import { createTestPages } from "../pages/test-helpers.ts";
import { createTestProperties } from "../properties/test-helpers.ts";
import { createTestRows } from "../rows/test-helpers.ts";
import { createExportService, type ExportLimits } from "./service.ts";

export const APP_URL = "https://notes.example.test";

/** Test-only: the export service over a real database, with files in an in-memory blob store. */
export async function createTestExports(db: Db, limits?: ExportLimits) {
  const files = await createTestFiles(db);
  const { service: pages, access, write, hooks } = createTestPages(db);
  const { service: rows } = createTestRows(db);
  const sup = createOpSupport({ write, db, access, pagesPort: createPagesPort(db), now: () => FIXED_NOW, newId, hooks });
  const service = createExportService({
    db,
    access,
    pages,
    rows,
    files: files.service,
    pageFacts: sup.pageFacts,
    appUrl: APP_URL,
    ...(limits === undefined ? {} : { limits }),
  });
  return {
    service,
    pages,
    rows,
    files,
    collections: createTestCollections(db).service,
    properties: createTestProperties(db).service,
    close: files.close,
  };
}

/** Test-only: replaces a page's stored body. */
export async function writeBody(db: Db, pageId: PageId, blocks: ServerPartialBlock[]): Promise<void> {
  await seedPageDoc(db.orm, { pageId, ydoc: Y.encodeStateAsUpdate(blocksToYDoc(blocks)) });
}

/** Test-only: a ready file uploaded to `pageId`. */
export async function seedFile(
  db: Db,
  blob: BlobStore,
  o: { workspaceId: WorkspaceId; pageId: PageId; userId: UserId; name: string; bytes: Buffer },
): Promise<FileId> {
  const id = FileId.parse(newId());
  const { workspaceId, pageId, name, bytes } = o;
  await blob.put(id, bytes, { contentType: "application/octet-stream", contentLength: bytes.length });
  await db.orm.insert(files).values({
    id, workspaceId, pageId, name, mime: "application/octet-stream", size: bytes.length, uploadKey: id, storageKey: id, status: "ready", uploadedBy: o.userId,
  });
  await db.orm.insert(fileRefs).values({ workspaceId, fileId: id, pageId });
  return id;
}
