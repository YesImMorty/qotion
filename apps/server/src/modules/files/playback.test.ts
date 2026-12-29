import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FileId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { seedPage } from "../../../test/harness/content.ts";
import { seedTeam, seedTeamMember } from "../workspaces/test-helpers.ts";
import { buildFilesApp, type FilesApp } from "./route-test-helpers.ts";
import { sniffMime } from "./sniff.ts";
import { createTestFiles, seedFilesScenario, type FilesScenario, type TestFiles } from "./test-helpers.ts";

const db = getTestDb();
let s: FilesScenario;
let local: TestFiles;
let signed: TestFiles;
let web: FilesApp;
let signedWeb: FilesApp;
/** Keys read from either store. */
const opened: string[] = [];

const filler = Buffer.from(Array.from({ length: 200 }, (_, i) => i));
/** An `ftyp` box, then bytes that name their own position. */
const ftyp = (brand: string): Buffer =>
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(4), Buffer.from(`${brand}isom`), filler]);
const MP4 = ftyp("isom");
const HTML = Buffer.from("<!doctype html><script>alert(1)</script>");

async function appFor(t: TestFiles): Promise<FilesApp> {
  const app = await buildFilesApp(t);
  for (const [name, id] of [["owner", s.ownerId], ["member", s.memberId]] as const) {
    app.auth.addDevice(name, [{ id, email: `${name}@example.test`, name, image: null }]);
  }
  return app;
}

beforeAll(async () => {
  s = await seedFilesScenario(db);
  const counted = (t: () => TestFiles): Pick<TestFiles["blob"], "get"> => ({
    get: (key, range) => {
      opened.push(key);
      return t().blob.get(key, range);
    },
  });
  local = await createTestFiles(db, { blobOverrides: counted(() => local) });
  signed = await createTestFiles(db, {
    blobOverrides: { ...counted(() => signed), signedGetUrl: async (key) => `https://bucket.example/${key}?sig=abc` },
  });
  web = await appFor(local);
  signedWeb = await appFor(signed);
});

afterAll(async () => {
  for (const { app } of [web, signedWeb]) await app.close();
  for (const t of [local, signed]) await t.close();
  await closeTestDb();
});

async function stored(t: TestFiles, bytes: Buffer, over: { name?: string; mime?: string; pageId?: FilesScenario["pageId"] } = {}): Promise<FileId> {
  const { file } = await t.service.create(s.ownerCtx, { pageId: s.pageId, name: "clip.mp4", mime: "video/mp4", size: bytes.length, ...over });
  await t.blob.put(`${s.workspaceId}/${file.id}/upload`, bytes, { contentType: "application/octet-stream", contentLength: bytes.length });
  await t.service.complete(s.ownerCtx, { fileId: file.id });
  return file.id;
}

function get(app: FastifyInstance, id: FileId, o: { range?: string; who?: string; method?: "GET" | "HEAD"; ifRange?: string } = {}) {
  return app.inject({
    method: o.method ?? "GET",
    url: `/api/v1/files/${id}`,
    headers: {
      cookie: `tn-fake=${o.who ?? "owner"}`,
      ...(o.range === undefined ? {} : { range: o.range }),
      ...(o.ifRange === undefined ? {} : { "if-range": o.ifRange }),
    },
  });
}

describe("video and audio playback", () => {
  it("serves a sniffed video with its type and as a download when opened, keeps the sandbox headers and offers ranges", async () => {
    const res = await get(web.app, await stored(local, MP4));
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      "content-type": "video/mp4",
      "content-disposition": expect.stringMatching(/^attachment;/),
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "no-store",
      "accept-ranges": "bytes",
    });
    expect(res.rawPayload.equals(MP4)).toBe(true);
  });

  it.each([
    ["bytes=0-1", 0, 1],
    ["bytes=100-", 100, MP4.length - 1],
    ["bytes=-20", MP4.length - 20, MP4.length - 1],
    ["bytes=150-9999", 150, MP4.length - 1],
  ])("206 for %s", async (range, start, end) => {
    const res = await get(web.app, await stored(local, MP4), { range });
    expect(res.statusCode).toBe(206);
    expect(res.headers).toMatchObject({
      "content-range": `bytes ${start}-${end}/${MP4.length}`,
      "content-length": String(end - start + 1),
      "content-security-policy": "sandbox; default-src 'none'",
      "content-type": "video/mp4",
    });
    expect(res.rawPayload.equals(MP4.subarray(start, end + 1))).toBe(true);
  });

  it("416 past the end; the whole file for several ranges, an If-Range or a HEAD", async () => {
    const id = await stored(local, MP4);
    const past = await get(web.app, id, { range: `bytes=${MP4.length}-` });
    expect(past.statusCode).toBe(416);
    expect(past.headers["content-range"]).toBe(`bytes */${MP4.length}`);
    expect(past.json()).toMatchObject({ error: { code: "RANGE_NOT_SATISFIABLE" } });
    const whole = [{ range: "bytes=0-1,4-5" }, { range: "bytes=0-1", ifRange: '"abc"' }, { range: "bytes=0-1", method: "HEAD" as const }];
    for (const request of whole) {
      const res = await get(web.app, id, request);
      expect([res.statusCode, res.headers["content-length"]]).toEqual([200, String(MP4.length)]);
    }
  });

  it.each([
    ["HTML named and declared as a video", HTML, { name: "clip.mp4", mime: "video/mp4" }],
    ["HTML declared as audio", HTML, { name: "talk.mp3", mime: "audio/mpeg" }],
    ["an AVI", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("AVI LIST"), filler]), { name: "clip.avi", mime: "video/mp4" }],
  ])("%s is an attachment without a type, ranges or not", async (_name, bytes, declared) => {
    const id = await stored(local, bytes, declared);
    for (const res of [await get(web.app, id), await get(web.app, id, { range: "bytes=0-9" })]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/octet-stream");
      expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["accept-ranges"]).toBeUndefined();
    }
  });

  it("a type the bytes confirm wins over the declared one", async () => {
    const res = await get(web.app, await stored(local, ftyp("M4A "), { name: "page.html", mime: "text/html" }));
    expect(res.headers["content-type"]).toBe("audio/mp4");
  });

  it("checks page access on every range request", async () => {
    const teamId = await seedTeam(db, { workspaceId: s.workspaceId, name: "Closed", visibility: "private" });
    await seedTeamMember(db, { workspaceId: s.workspaceId, teamId, userId: s.ownerId });
    const pageId = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId, createdBy: s.ownerId });
    const id = await stored(local, MP4, { pageId });
    expect((await get(web.app, id, { range: "bytes=0-1" })).statusCode).toBe(206);
    for (const range of ["bytes=0-1", "bytes=9999-"]) expect((await get(web.app, id, { range, who: "member" })).statusCode).toBe(404);
    expect((await app401(id)).statusCode).toBe(401);
    await db.pool.query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, s.ownerId]);
    expect((await get(web.app, id, { range: "bytes=2-3" })).statusCode).toBe(404);
  });

  it("streams a video from a presigning store too, and still redirects a plain file", async () => {
    const part = await get(signedWeb.app, await stored(signed, MP4), { range: "bytes=4-7" });
    expect([part.statusCode, part.body]).toEqual([206, "ftyp"]);
    const file = await get(signedWeb.app, await stored(signed, Buffer.from("plain"), { name: "a.txt", mime: "text/plain" }));
    expect(file.statusCode).toBe(302);
  });
});

describe("HEAD", () => {
  /** What a HEAD must repeat; the rest differs between any two replies. */
  const compared = ({ headers }: { headers: Record<string, unknown> }): Record<string, unknown> =>
    Object.fromEntries(Object.entries(headers).filter(([name]) => !/^(date|x-request-id|x-ratelimit-.*)$/.test(name)));

  it.each([
    ["a video", MP4, { name: "clip.mp4", mime: "video/mp4" }],
    ["another file", Buffer.from("plain text"), { name: "notes.txt", mime: "text/plain" }],
  ])("of %s has the headers of a GET and never opens the stored file", async (_name, bytes, declared) => {
    const id = await stored(local, bytes, declared);
    const whole = await get(web.app, id);
    opened.length = 0;
    // RFC 9110 defines Range for GET alone, so a HEAD with one still describes the whole file.
    for (const range of [undefined, "bytes=0-1", "bytes=99999-"]) {
      const head = await get(web.app, id, { method: "HEAD", ...(range === undefined ? {} : { range }) });
      expect([head.statusCode, head.body]).toEqual([200, ""]);
      expect(compared(head)).toEqual(compared(whole));
    }
    expect(opened).toEqual([]);
  });

  it("of an image tells the size of the stripped copy, not of the upload", async () => {
    const id = await stored(local, MP4);
    await db.pool.query("UPDATE files SET sniffed_mime = 'image/png', size = 5 WHERE id = $1", [id]);
    const head = await get(web.app, id, { method: "HEAD" });
    expect(head.headers["content-length"]).toBe(String(MP4.length));
    expect(compared(head)).toEqual(compared(await get(web.app, id)));
  });

  it("checks page access, and with S3 storage opens nothing for a video and redirects a plain file like a GET", async () => {
    expect((await web.app.inject({ method: "HEAD", url: `/api/v1/files/${await stored(local, MP4)}` })).statusCode).toBe(401);
    const video = await stored(signed, MP4);
    const file = await stored(signed, Buffer.from("plain"), { name: "a.txt", mime: "text/plain" });
    opened.length = 0;
    const head = await get(signedWeb.app, video, { method: "HEAD" });
    expect([head.statusCode, head.headers["content-length"], head.headers["accept-ranges"]]).toEqual([200, String(MP4.length), "bytes"]);
    expect((await get(signedWeb.app, file, { method: "HEAD" })).statusCode).toBe(302);
    expect(opened).toEqual([]);
  });
});

const app401 = (id: FileId) => web.app.inject({ method: "GET", url: `/api/v1/files/${id}`, headers: { range: "bytes=0-1" } });

describe("sniffMime on the start of a file", () => {
  it.each([
    ["video/mp4", ftyp("isom")],
    ["video/quicktime", ftyp("qt  ")],
    ["audio/x-m4a", ftyp("M4A ")],
    // Cover art can push the first frame past the sniffed bytes.
    ["audio/mpeg", Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 7, 0, 0]), Buffer.alloc(4090)])],
    ["audio/flac", Buffer.concat([Buffer.from("fLaC"), filler])],
    ["audio/wav", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), filler])],
  ])("%s", async (mime, bytes) => {
    expect(await sniffMime(bytes)).toBe(mime);
  });
});
