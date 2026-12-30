import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PageId, PropertyId, RowId, type CollectionId, type FileId, type PropertyType, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { readZip } from "../../../../test/harness/zip.ts";
import { systemCtx, type ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
import { collect } from "../../files/test-helpers.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import type { ServerPartialBlock } from "../docs/blocks/convert.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { APP_URL, createTestExports, seedFile, writeBody } from "./test-helpers.ts";

const db = getTestDb();
let t: Awaited<ReturnType<typeof createTestExports>>;

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;

beforeAll(async () => {
  t = await createTestExports(db);
});

afterAll(async () => {
  await t.close();
  await closeTestDb();
});

const as = (userId: UserId, workspaceId: WorkspaceId = world.workspaceId): ServiceCtx => userCtx({ userId, workspaceId, clientMutationId: newId() });
const owner = () => as(world.ownerId);

const newPage = (title: string, over: { parentPageId?: PageId; teamId?: TeamId; trashedAt?: Date; position?: string } = {}) =>
  seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId, title, ...over });

const newFile = (pageId: PageId, name: string, bytes = "bytes"): Promise<FileId> =>
  seedFile(db, t.files.blob, { workspaceId: world.workspaceId, pageId, userId: world.ownerId, name, bytes: Buffer.from(bytes) });

const says = (value: string): ServerPartialBlock => ({ type: "paragraph", content: value });
const mentions = (pageId: PageId): ServerPartialBlock => ({ type: "paragraph", content: [{ type: "pageMention", props: { pageId } }] });

async function unpack(archive: Promise<{ stream: Readable }>): Promise<Record<string, string>> {
  const files = readZip(await collect((await archive).stream));
  return Object.fromEntries([...files].map(([name, data]) => [name, data.toString()]));
}
const exportPage = (pageId: PageId, ctx = owner()) => unpack(t.service.page(ctx, { pageId }));
const exportWorkspace = (ctx = owner()) => unpack(t.service.workspace(ctx, undefined));

beforeAll(async () => {
  world = await seedPagesWorld(db);
});

describe("export service", () => {
  it("has only guarded methods, closed to the system", async () => {
    expect(() => assertEveryMethodIsOp(t.service)).not.toThrow();
    const system = systemCtx({ workspaceId: world.workspaceId, requestId: "r", now: FIXED_NOW, newId });
    await expect(t.service.workspace(system, undefined)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("a page export", () => {
  it("holds the page and its subpages, each under its title", async () => {
    const root = await newPage("Поездка 🚀");
    const day = await newPage("Day 1/2", { parentPageId: root });
    await newPage("Food", { parentPageId: day });
    await writeBody(db, root, [{ type: "heading", props: { level: 2 }, content: "Plan" }, says("Pack light")]);
    const archive = await t.service.page(owner(), { pageId: root });
    expect(archive.fileName).toBe("Поездка 🚀.zip");
    expect(await unpack(Promise.resolve(archive))).toEqual({
      "Поездка 🚀.md": "# Поездка 🚀\n\n## Plan\n\nPack light\n",
      "Поездка 🚀/Day 1-2.md": "# Day 1/2\n",
      "Поездка 🚀/Day 1-2/Food.md": "# Food\n",
    });
  });

  it("links pages of the export, by mention and by address, and names the others", async () => {
    const root = await newPage("Root");
    const one = await newPage("One", { parentPageId: root });
    const two = await newPage("Two [b]", { parentPageId: root });
    const outside = await newPage("Outside");
    const hidden = await newPage("Hidden plan", { teamId: world.privateTeamId });
    const address = `${APP_URL}/u/0/w/team/p/${root}#block-x`;
    await writeBody(db, one, [
      mentions(root),
      mentions(two),
      mentions(outside),
      mentions(hidden),
      { type: "paragraph", content: [{ type: "link", href: address, content: "home" }] },
      { type: "paragraph", content: [{ type: "link", href: "https://example.com/w/x/p/y", content: "web" }] },
      { type: "paragraph", content: [{ type: "mention", props: { userId: world.ownerId } }] },
      { type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "pageMention", props: { pageId: two } }]] }] } },
    ]);
    const text = (await exportPage(root, as(world.memberId)))["Root/One.md"] ?? "";
    expect(text).toContain("[Root](../Root.md)");
    expect(text).toContain("[Two \\[b\\]](Two%20%5Bb%5D.md)");
    expect(text).toContain("\nOutside\n");
    expect(text).not.toContain("Hidden plan");
    expect(text).toContain("[home](../Root.md)");
    expect(text).toContain("[web](https://example.com/w/x/p/y)");
    expect(text).not.toContain(world.ownerId);
    expect(text).toMatch(/\| \[Two/);
  });

  it("stores each used file once and links it relatively", async () => {
    const root = await newPage("Album");
    const sub = await newPage("Sub", { parentPageId: root });
    const cat = await newFile(root, "кот 1.png", "cat");
    const other = await newFile(sub, "КОТ 1.png", "other cat");
    const doc = await newFile(sub, "../plan.pdf", "pdf");
    const image = (id: FileId, caption = ""): ServerPartialBlock => ({ type: "image", props: { url: `/api/v1/files/${id}`, caption } });
    await writeBody(db, root, [image(cat, "My cat")]);
    await writeBody(db, sub, [image(cat), image(other), { type: "file", props: { url: `/api/v1/files/${doc}`, name: "plan.pdf" } }]);
    const files = await exportPage(root);
    expect(files["Album.md"]).toBe("# Album\n\n![My cat](files/кот%201.png)\n");
    expect(files["Album/Sub.md"]).toBe("# Sub\n\n![](../files/кот%201.png)\n\n![](../files/КОТ%201%202.png)\n\n[plan.pdf](../files/-plan.pdf)\n");
    expect(files["files/кот 1.png"]).toBe("cat");
    expect(files["files/КОТ 1 2.png"]).toBe("other cat");
    expect(files["files/-plan.pdf"]).toBe("pdf");
    expect(Object.keys(files)).toHaveLength(5);
  });

  it("links videos and audio clips like other files", async () => {
    const root = await newPage("Talk");
    const video = await newFile(root, "clip.mp4", "video bytes");
    const audio = await newFile(root, "interview.mp3", "audio bytes");
    await writeBody(db, root, [
      { type: "video", props: { url: `/api/v1/files/${video}`, name: "clip.mp4", caption: "Opening [take 2]" } },
      { type: "audio", props: { url: `/api/v1/files/${audio}`, name: "interview.mp3" } },
    ]);
    const files = await exportPage(root);
    expect(files["Talk.md"]).toBe("# Talk\n\n[Opening \\[take 2\\]](files/clip.mp4)\n\n[interview.mp3](files/interview.mp3)\n");
    expect(files["files/clip.mp4"]).toBe("video bytes");
    expect(files["files/interview.mp3"]).toBe("audio bytes");
  });

  it("leaves out a file the reader may not have", async () => {
    const secret = await newPage("Vault", { teamId: world.privateTeamId });
    const file = await newFile(secret, "secret.png", "secret");
    const root = await newPage("Leak");
    await writeBody(db, root, [{ type: "image", props: { url: `/api/v1/files/${file}`, caption: "Scan" } }]);
    expect(await exportPage(root, as(world.memberId))).toEqual({ "Leak.md": "# Leak\n\nScan\n" });
    expect(Object.keys(await exportPage(root))).toEqual(["Leak.md", "files/secret.png"]);
  });

  it("skips trashed subpages and refuses a trashed page", async () => {
    const root = await newPage("Kept");
    const gone = await newPage("Gone", { parentPageId: root, trashedAt: FIXED_NOW });
    await newPage("Under gone", { parentPageId: gone, trashedAt: FIXED_NOW });
    await writeBody(db, root, [says("text")]);
    expect(Object.keys(await exportPage(root))).toEqual(["Kept.md"]);
    await expect(t.service.page(owner(), { pageId: gone })).rejects.toMatchObject({ code: "PAGE_TRASHED" });
  });

  it("answers 404 for a private page of others, another workspace's page and an unknown one", async () => {
    const secret = await newPage("Secret", { teamId: world.privateTeamId });
    const other = await seedWorkspace(db);
    const foreign = await seedPage(db.orm, { workspaceId: other.workspaceId, teamId: other.teamId, createdBy: other.userId, title: "Foreign" });
    await expect(t.service.page(as(world.memberId), { pageId: secret })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(t.service.page(owner(), { pageId: foreign })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(t.service.page(as(other.userId), { pageId: secret })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(t.service.page(owner(), { pageId: PageId.parse(newId()) })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("a database export", () => {
  let host: PageId;
  let databaseId: CollectionId;
  const props = new Map<string, PropertyId>();

  async function newProperty(name: string, type: PropertyType, config?: Record<string, unknown>): Promise<PropertyId> {
    const { property } = await t.properties.create(owner(), { collectionId: databaseId, name, type, ...(config === undefined ? {} : { config }) });
    props.set(name, property.def.id);
    return property.def.id;
  }
  const newRow = (title: string, values: Record<string, unknown> = {}) =>
    t.rows.create(owner(), {
      collectionId: databaseId,
      props: { [String(props.get("Name"))]: [{ text: title }], ...Object.fromEntries(Object.entries(values).map(([name, value]) => [String(props.get(name)), value])) },
    });

  beforeAll(async () => {
    host = await newPage("Host");
    const bundle = await t.collections.create(owner(), { parent: { type: "page", pageId: host }, inline: true, title: "Tasks" });
    databaseId = bundle.collection.id;
    const title = bundle.properties[0];
    if (title === undefined) throw new Error("the database has no title property");
    props.set("Name", title.def.id);
    await newProperty("Count", "number", { format: "number_with_commas" });
    await newProperty("Done", "checkbox");
    await newProperty("Due", "date");
    await newProperty("=Note", "text");
    await newProperty("Owner", "person");
    await newProperty("Link", "relation", { targetCollectionId: databaseId });
    await newProperty("Files", "files");
    await newProperty("Double", "formula", { formulaVersion: 1, expression: `prop("${String(props.get("Count"))}") * 2` });
  });

  it("writes every row to the CSV, a page for rows with a body, and links to both", async () => {
    const written = await newRow("Write", { Count: 1234.5, Done: true, Due: { start: "2026-01-02", end: "2026-01-05" }, "=Note": [{ text: "=1+1, \"x\"" }], Owner: [world.ownerId] });
    const empty = await newRow("Empty", { Count: -3, Link: [written.row.id] });
    const file = await newFile(PageId.parse(empty.row.id), "a.txt", "attached");
    await t.rows.patch(owner(), { rowId: empty.row.id, props: { [String(props.get("Files"))]: [{ kind: "file", fileId: file, name: "a.txt" }, { kind: "link", url: "https://example.com", name: "web" }] } });
    await writeBody(db, PageId.parse(written.row.id), [says("Row body")]);
    await writeBody(db, PageId.parse(empty.row.id), [{ type: "paragraph" }, { type: "paragraph" }]);
    await writeBody(db, host, [
      { type: "databaseView", props: { databaseId, viewId: newId() } },
      mentions(PageId.parse(written.row.id)),
      mentions(PageId.parse(empty.row.id)),
    ]);
    const files = await exportPage(host);
    expect(Object.keys(files)).toEqual(["Host.md", "Host/Tasks.csv", "files/a.txt", "Host/Tasks/Write.md"]);
    expect(files["Host.md"]).toBe("# Host\n\n[Tasks](Host/Tasks.csv)\n\n[Write](Host/Tasks/Write.md)\n\n[Empty](Host/Tasks.csv)\n");
    expect(files["Host/Tasks/Write.md"]).toBe("# Write\n\nRow body\n");
    const [head, first, second, end] = (files["Host/Tasks.csv"] ?? "").split("\r\n");
    expect(head).toBe("\uFEFFName,Count,Done,Due,'=Note,Owner,Link,Files,Double");
    expect(first).toMatch(/^Write,1234\.5,Yes,2026-01-02\/2026-01-05,"'=1\+1, ""x""",[^,]+,,,2469$/);
    expect(second).toBe('Empty,-3,No,,,,Write,"../files/a.txt, https://example.com",-6');
    expect(end).toBe("");
  });

  it("leaves out trashed rows and goes past one page of rows", async () => {
    for (let i = 0; i < 120; i += 1) await newRow(`Bulk ${i}`);
    const { row } = await newRow("Thrown away");
    await writeBody(db, PageId.parse(row.id), [says("gone")]);
    await t.pages.trash(owner(), { pageId: PageId.parse(RowId.parse(row.id)) });
    const files = await exportPage(PageId.parse(databaseId));
    const csv = files["Tasks.csv"] ?? "";
    expect(csv.match(/^Bulk \d+,/gm)).toHaveLength(120);
    expect(csv).toContain("Bulk 119,");
    expect(JSON.stringify(files)).not.toContain("Thrown away");
  });
});

describe("what changes while an export is sent", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Runs `change` when the export first reads rows, so after it has listed its pages. */
  function beforeRows(change: () => Promise<unknown>) {
    const { list } = t.rows;
    return vi.spyOn(t.rows, "list").mockImplementationOnce(async (ctx, input) => {
      await change();
      return list(ctx, input);
    });
  }

  async function newDatabase(rows: number) {
    const root = await newPage("Work");
    const { collection, properties } = await t.collections.create(owner(), { parent: { type: "page", pageId: root }, inline: true, title: "List" });
    const title = String(properties[0]?.def.id);
    const rowIds: PageId[] = [];
    for (let i = 0; i < rows; i += 1) {
      const { row } = await t.rows.create(owner(), { collectionId: collection.id, props: { [title]: [{ text: `Row ${i}` }] } });
      rowIds.push(PageId.parse(row.id));
      await writeBody(db, PageId.parse(row.id), [says("body")]);
    }
    return { root, databaseId: PageId.parse(collection.id), rowIds };
  }

  it("ends the CSV of a database trashed meanwhile, and goes on without its rows", async () => {
    const { root, databaseId } = await newDatabase(120);
    await newPage("After", { parentPageId: root, position: "zz" });
    const list = beforeRows(() => t.pages.trash(owner(), { pageId: databaseId }));
    expect(await exportPage(root)).toEqual({ "Work.md": "# Work\n", "Work/List.csv": "\uFEFFName\r\n", "Work/After.md": "# After\n" });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("keeps the rows read before the database went away", async () => {
    const { root } = await newDatabase(120);
    const { list } = t.rows;
    vi.spyOn(t.rows, "list").mockImplementationOnce((ctx, input) => list(ctx, input)).mockRejectedValueOnce(new AppError("FORBIDDEN"));
    const csv = (await exportPage(root))["Work/List.csv"] ?? "";
    expect(csv.match(/^Row \d+\r$/gm)).toHaveLength(100);
  });

  it("leaves out a row and a page trashed meanwhile", async () => {
    const { root, rowIds } = await newDatabase(2);
    const later = await newPage("Later", { parentPageId: root, position: "zz" });
    beforeRows(async () => {
      for (const pageId of [rowIds[0] ?? root, later]) await t.pages.trash(owner(), { pageId });
    });
    const files = await exportPage(root);
    expect(Object.keys(files)).toEqual(["Work.md", "Work/List.csv", "Work/List/Row 1.md"]);
    expect(files["Work/List.csv"]).toBe("\uFEFFName\r\nRow 1\r\n");
  });

  it("still fails when rows cannot be read for any other reason", async () => {
    const { root } = await newDatabase(1);
    vi.spyOn(t.rows, "list").mockRejectedValueOnce(new Error("database down"));
    await expect(exportPage(root)).rejects.toThrow("database down");
  });

  async function pageWithFile() {
    const root = await newPage("Photos");
    const file = await newFile(root, "cat.png", "cat");
    await writeBody(db, root, [{ type: "image", props: { url: `/api/v1/files/${file}` } }]);
    return { root, file };
  }

  it("leaves out a file deleted after its page was written", async () => {
    const { root } = await pageWithFile();
    vi.spyOn(t.files.service, "openContent").mockRejectedValueOnce(new AppError("NOT_FOUND"));
    expect(Object.keys(await exportPage(root))).toEqual(["Photos.md"]);
  });

  it("closes a file that was being opened when the reader left", async () => {
    const { root } = await pageWithFile();
    const { stream } = await t.service.page(owner(), { pageId: root });
    const content = new Readable({
      read() {
        this.push(randomBytes(50_000));
      },
    });
    const opened = vi.spyOn(t.files.service, "openContent").mockImplementationOnce(async () => {
      stream.destroy();
      return { stream: content, size: 1_000_000 };
    });
    stream.on("error", () => undefined).resume();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(content.destroyed).toBe(true));
  });
});

describe("a workspace export", () => {
  it("has one folder per teamspace, and nothing the reader cannot open", async () => {
    world = await seedPagesWorld(db);
    const other = await seedWorkspace(db);
    await seedPage(db.orm, { workspaceId: other.workspaceId, teamId: other.teamId, createdBy: other.userId, title: "Other workspace" });
    const shared = await newPage("Shared");
    await newPage("Child", { parentPageId: shared });
    await newPage("Old", { trashedAt: FIXED_NOW });
    await newPage("Hidden", { teamId: world.privateTeamId });
    await t.pages.getTree(as(world.memberId), undefined);
    const tree = await t.pages.getTree(owner(), undefined);
    const personal = tree.teams.find((team) => team.kind === "personal");
    await newPage("Diary", { teamId: personal?.id });

    const mine = Object.keys(await exportWorkspace());
    expect(mine.map((path) => path.split("/").slice(1).join("/")).sort()).toEqual(["Diary.md", "Hidden.md", "Shared.md", "Shared/Child.md"]);
    expect(mine).toContain("Private/Diary.md");
    expect(mine).toContain("Secret/Hidden.md");

    const theirs = Object.keys(await exportWorkspace(as(world.memberId)));
    expect(theirs.map((path) => path.split("/").slice(1).join("/"))).toEqual(["Shared.md", "Shared/Child.md"]);
    await expect(t.service.workspace(as(other.userId), undefined)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is an empty archive for a workspace without pages", async () => {
    const empty = await seedWorkspace(db);
    expect(await exportWorkspace(as(empty.userId, empty.workspaceId))).toEqual({});
  });
});

describe("export limits", () => {
  it("refuses too many pages, files or bytes before anything is sent", async () => {
    world = await seedPagesWorld(db);
    const root = await newPage("Root");
    await newPage("Sub", { parentPageId: root });
    await newFile(root, "a.bin", "x".repeat(100));
    const limits = { maxPages: 10, maxFiles: 10, maxBytes: 1_000 };
    for (const over of [{ maxPages: 1 }, { maxFiles: 0 }, { maxBytes: 99 }]) {
      const small = await createTestExports(db, { ...limits, ...over });
      await expect(small.service.page(owner(), { pageId: root })).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
      await expect(small.service.workspace(owner(), undefined)).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
      await small.close();
    }
  });

  it("leaves room for the text next to files that just fit", async () => {
    const root = await newPage("Full");
    const file = await newFile(root, "a.bin", "x".repeat(1_000));
    await writeBody(db, root, [says("text"), { type: "file", props: { url: `/api/v1/files/${file}`, name: "a.bin" } }]);
    const tight = await createTestExports(db, { maxPages: 10, maxFiles: 10, maxBytes: 1_000 });
    vi.spyOn(tight.files.service, "openContent").mockResolvedValueOnce({ stream: Readable.from([Buffer.alloc(1_000)]), size: 1_000 });
    expect(Object.keys(await unpack(tight.service.page(owner(), { pageId: root })))).toEqual(["Full.md", "files/a.bin"]);
    await tight.close();
  });
});
