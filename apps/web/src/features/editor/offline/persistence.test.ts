import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { DocRow, activateUser, closeUserResources, openUserDb } from "../../../common/offline/db.ts";
import { docName } from "../../../common/offline/keys.ts";
import { getPending } from "../../../common/offline/pending.ts";
import { wipeUser } from "../../../common/offline/wipe.ts";
import { attachOfflinePersistence } from "./persistence.ts";

const userId = UserId.parse("01950000-0000-7000-8000-0000000000a1");
const workspaceId = WorkspaceId.parse("01950000-0000-7000-8000-000000000001");
const fixedNow = (): string => "2026-12-09T10:00:00.000Z";

afterEach(async () => {
  await closeUserResources(userId);
});

describe("attachOfflinePersistence", () => {
  it("uses docName tn:v1:<u>:<p>:s<schema version> and writes the docs registry row with workspaceId", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p1";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    expect(persistence.docName).toBe(docName(userId, pageId));

    await persistence.whenLoaded;
    expect(persistence.hasLocalState()).toBe(false);

    const db = await openUserDb(userId);
    const row = DocRow.parse(await db.get("docs", pageId));
    expect(row).toEqual({
      v: 1,
      docName: docName(userId, pageId),
      workspaceId,
      pending: false,
      updatedAt: fixedNow(),
    });
    doc.destroy();
  });

  it("persists an offline update across re-attaching on a fresh Y.Doc", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p2";
    const doc1 = new Y.Doc();
    const p1 = attachOfflinePersistence(doc1, { userId, workspaceId, pageId, now: fixedNow });
    await p1.whenLoaded;

    doc1.getText("body").insert(0, "hello offline");
    await p1.setPending(true);
    expect(p1.hasLocalState()).toBe(true);
    expect(getPending().docs).toBe(1);

    await p1.destroy();
    doc1.destroy();

    const doc2 = new Y.Doc();
    const p2 = attachOfflinePersistence(doc2, { userId, workspaceId, pageId, now: fixedNow });
    await p2.whenLoaded;

    expect(p2.hasLocalState()).toBe(true);
    expect(doc2.getText("body").toString()).toBe("hello offline");

    await p2.setPending(false);
    await p2.destroy();
    doc2.destroy();
  });

  it("closeUserResources(u) destroys the persistence", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p3";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;

    await closeUserResources(userId);

    doc.getText("body").insert(0, "after close");
    doc.destroy();

    const freshDoc = new Y.Doc();
    const fresh = attachOfflinePersistence(freshDoc, { userId, workspaceId, pageId, now: fixedNow });
    await fresh.whenLoaded;
    expect(fresh.hasLocalState()).toBe(false);
    expect(freshDoc.getText("body").toString()).toBe("");
    freshDoc.destroy();
  });
});

describe("setPending connection reuse", () => {
  it("opens the user database once for many setPending calls, and the last call wins", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p9";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;

    const open = vi.spyOn(indexedDB, "open");
    try {
      const writes: Promise<void>[] = [];
      for (let i = 0; i < 50; i += 1) writes.push(persistence.setPending(i % 2 === 0));
      writes.push(persistence.setPending(true), persistence.setPending(false));
      await Promise.all(writes);
      expect(open.mock.calls.filter(([name]) => name === `tn:v1:${userId}`)).toHaveLength(0);
    } finally {
      open.mockRestore();
    }
    const db = await openUserDb(userId);
    expect(DocRow.parse(await db.get("docs", pageId)).pending).toBe(false);
    await persistence.destroy();
    doc.destroy();
  });
});

/** `IDBFactory.open` of one database answers `ms` late, as on a busy disk. */
function slowOpen(slowName: string, ms: number): void {
  const open = indexedDB.open.bind(indexedDB);
  vi.spyOn(indexedDB, "open").mockImplementation((name, version) => {
    if (name !== slowName) return open(name, version);
    const late = {} as IDBOpenDBRequest;
    setTimeout(() => {
      const real = open(name, version);
      real.onupgradeneeded = (event) => late.onupgradeneeded?.(event);
      real.onsuccess = (event) => late.onsuccess?.(event);
    }, ms);
    return late;
  });
}

describe("the local copy of an older editor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    activateUser(userId);
  });

  const oldName = (pageId: string): string => `tn:v1:${userId}:${pageId}`;

  async function leaveOldCopy(pageId: string, text: string): Promise<void> {
    const doc = new Y.Doc();
    const old = new IndexeddbPersistence(oldName(pageId), doc);
    await old.whenSynced;
    doc.getText("body").insert(0, text);
    await old.destroy();
    const db = await openUserDb(userId);
    await db.put("docs", { v: 1, docName: oldName(pageId), workspaceId, pending: true, updatedAt: fixedNow() }, pageId);
  }

  const setRow = async (pageId: string, name: string, pending: boolean): Promise<void> => {
    await (await openUserDb(userId)).put("docs", { v: 1, docName: name, workspaceId, pending, updatedAt: fixedNow() }, pageId);
  };
  const rowOf = async (pageId: string): Promise<DocRow> => DocRow.parse(await (await openUserDb(userId)).get("docs", pageId));
  const dbNames = async (): Promise<string[]> => (await indexedDB.databases()).map((d) => d.name ?? "");

  async function textIn(name: string): Promise<string> {
    const doc = new Y.Doc();
    const stored = new IndexeddbPersistence(name, doc);
    await stored.whenSynced;
    await stored.destroy();
    return doc.getText("body").toString();
  }

  it("is taken over once, still pending, and later edits stay out of its database", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000q1";
    await leaveOldCopy(pageId, "unsent");
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;

    expect(doc.getText("body").toString()).toBe("unsent");
    doc.getText("body").insert(0, "new ");
    const row = DocRow.parse(await (await openUserDb(userId)).get("docs", pageId));
    expect(row).toMatchObject({ docName: docName(userId, pageId), pending: true });
    await persistence.destroy();

    expect(await textIn(docName(userId, pageId))).toBe("new unsent");
    expect(await textIn(oldName(pageId))).toBe("");
  });

  it("a newer editor's database is left alone", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000q2";
    const newer = `${oldName(pageId)}:s999`;
    const doc = new Y.Doc();
    const other = new IndexeddbPersistence(newer, doc);
    await other.whenSynced;
    doc.getText("body").insert(0, "from the future");
    await other.destroy();
    await (await openUserDb(userId)).put("docs", { v: 1, docName: newer, workspaceId, pending: true, updatedAt: fixedNow() }, pageId);

    const mine = new Y.Doc();
    const persistence = attachOfflinePersistence(mine, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    expect(mine.getText("body").toString()).toBe("");
    await persistence.destroy();
    expect(await textIn(newer)).toBe("from the future");
  });

  it.each([0, 60])("is taken over when the pending flag is set before the current database is open (%i ms late)", async (ms) => {
    const pageId = `01950000-0000-7000-8000-0000000001${ms.toString().padStart(2, "0")}`;
    await leaveOldCopy(pageId, "unsent");
    if (ms > 0) slowOpen(docName(userId, pageId), ms);
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    // The provider counts what comes from the local copy as unsent.
    doc.on("update", () => void persistence.setPending(true));
    // It has already synced the empty document: nothing unsent yet.
    void persistence.setPending(true);
    const early = persistence.setPending(false);
    await persistence.whenLoaded;
    await early;

    expect(doc.getText("body").toString()).toBe("unsent");
    expect(await rowOf(pageId)).toMatchObject({ docName: docName(userId, pageId), pending: true });
    await persistence.destroy();
    expect(await textIn(docName(userId, pageId))).toBe("unsent");
  });

  it("is still found when the row already names the current one", async () => {
    const pageId = "01950000-0000-7000-8000-000000000110";
    await leaveOldCopy(pageId, "left behind");
    await setRow(pageId, docName(userId, pageId), false);
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    expect(doc.getText("body").toString()).toBe("left behind");
    await persistence.destroy();
    expect(await textIn(oldName(pageId))).toBe("");
  });

  it("is not created for a page that has none", async () => {
    const pageId = "01950000-0000-7000-8000-000000000111";
    await setRow(pageId, oldName(pageId), true);
    const persistence = attachOfflinePersistence(new Y.Doc(), { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    expect((await dbNames()).filter((name) => name.includes(pageId))).toEqual([docName(userId, pageId)]);
  });

  it("reaches both of two tabs that open the page at once", async () => {
    const pageId = "01950000-0000-7000-8000-000000000112";
    await leaveOldCopy(pageId, "unsent");
    const docs = [new Y.Doc(), new Y.Doc()];
    const tabs = docs.map((doc) => attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow }));
    await Promise.all(tabs.map((tab) => tab.whenLoaded));
    expect(docs.map((doc) => doc.getText("body").toString())).toEqual(["unsent", "unsent"]);
    for (const tab of tabs) await tab.destroy();
    expect(await textIn(docName(userId, pageId))).toBe("unsent");
  });

  it("keeps what an old tab writes while its copy is being moved", async () => {
    const pageId = "01950000-0000-7000-8000-000000000113";
    await leaveOldCopy(pageId, "one");
    const oldDoc = new Y.Doc();
    const oldTab = new IndexeddbPersistence(oldName(pageId), oldDoc);
    await oldTab.whenSynced;
    const getAll = IDBObjectStore.prototype.getAll;
    let written = false;
    vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = getAll.apply(this, args);
      if (!written && this.transaction.db.name === oldName(pageId)) {
        written = true;
        oldDoc.getText("body").insert(3, " two");
      }
      return request;
    });
    const first = attachOfflinePersistence(new Y.Doc(), { userId, workspaceId, pageId, now: fixedNow });
    await first.whenLoaded;
    await first.destroy();
    expect(written).toBe(true);

    const doc = new Y.Doc();
    const second = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await second.whenLoaded;
    expect(doc.getText("body").toString()).toBe("one two");
    await second.destroy();
    await oldTab.destroy();
  });

  it("stays where it is when the current database cannot take it", async () => {
    const pageId = "01950000-0000-7000-8000-000000000114";
    await leaveOldCopy(pageId, "unsent");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.transaction.db.name === docName(userId, pageId) && args[0].length > 2) throw new DOMException("full", "QuotaExceededError");
      return add.apply(this, args);
    });
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    expect(doc.getText("body").toString()).toBe("unsent");
    await persistence.destroy();
    vi.restoreAllMocks();
    expect(await textIn(oldName(pageId))).toBe("unsent");
  });

  it("a wipe while it is being moved leaves no database behind", async () => {
    const pageId = "01950000-0000-7000-8000-000000000115";
    for (const ms of [0, 1, 2, 4, 8]) {
      activateUser(userId);
      await leaveOldCopy(pageId, "secret");
      const persistence = attachOfflinePersistence(new Y.Doc(), { userId, workspaceId, pageId, now: fixedNow });
      persistence.whenLoaded.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, ms));
      await wipeUser(userId, { storage: null, blockedTimeoutMs: 200 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await dbNames()).filter((name) => name.startsWith(`tn:v1:${userId}`))).toEqual([]);
    }
  });
});
