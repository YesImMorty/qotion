import { ACCOUNT_HEADER, ApiError, ListTeamsResponse, PageResponse, USER_HEADER, type TeamId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../test/harness/app.ts";
import { closeTestDb } from "../test/harness/db.ts";
import { readZip } from "../test/harness/zip.ts";
import { loadEnv } from "./env.ts";
import { newId } from "./ids.ts";

const DEV_ENV = { TEST_AUTH: "1", MAILER: "memory" };
const ORIGIN = new URL(loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, ...DEV_ENV }).appUrl).origin;

type Session = { headers: Record<string, string>; base: string; teamId: TeamId };

let app: FastifyInstance;
let ada: Session;
let bob: Session;

async function signIn(name: string): Promise<Session> {
  const res = await app.inject({
    method: "POST",
    url: "/api/test/sign-in",
    headers: { origin: ORIGIN, "content-type": "application/json", host: new URL(ORIGIN).host },
    payload: { email: `export-${newId()}@test.local`, name },
  });
  const { userId, accountIndex } = res.json<{ userId: string; accountIndex: number }>();
  const cookie = [res.headers["set-cookie"]].flat().map((c) => String(c).split(";")[0]).join("; ");
  const headers = { cookie, [ACCOUNT_HEADER]: String(accountIndex), [USER_HEADER]: userId };
  const workspaces = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
  const id = z.object({ workspaces: z.array(z.object({ id: z.string() })) }).parse(workspaces.json()).workspaces[0]?.id;
  const base = `/api/v1/workspaces/${String(id)}`;
  const teams = await app.inject({ method: "GET", url: `${base}/teams`, headers });
  const teamId = ListTeamsResponse.parse(teams.json()).teams[0]?.id;
  if (teamId === undefined) throw new Error("the new workspace has no team");
  return { headers, base, teamId };
}

async function newPage(me: Session, title: string, parentPageId: string | null = null): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: `${me.base}/pages`,
    headers: { ...me.headers, origin: ORIGIN, "content-type": "application/json" },
    payload: { teamId: me.teamId, parentPageId, afterId: null, title },
  });
  return PageResponse.parse(res.json()).page.id;
}

const get = (me: Session, url: string) => app.inject({ method: "GET", url, headers: me.headers });

beforeAll(async () => {
  const before = globalThis.__TN_TEST_ROUTES__;
  globalThis.__TN_TEST_ROUTES__ = true;
  try {
    app = await buildTestApp({ full: { env: DEV_ENV } });
  } finally {
    globalThis.__TN_TEST_ROUTES__ = before;
  }
  [ada, bob] = [await signIn("Ada"), await signIn("Bob")];
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("exportPage", () => {
  it("downloads a ZIP named after the page, with the headers of a served file", async () => {
    const pageId = await newPage(ada, "Отчёт");
    await newPage(ada, "Part", pageId);
    const res = await get(ada, `${ada.base}/pages/${pageId}/export`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="_____.zip"; filename*=UTF-8''${encodeURIComponent("Отчёт.zip")}`);
    expect(res.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect([...readZip(res.rawPayload).keys()]).toEqual(["Отчёт.md", "Отчёт/Part.md"]);
  });

  it("answers 404 to someone outside the workspace, through either workspace", async () => {
    const pageId = await newPage(ada, "Mine");
    for (const base of [ada.base, bob.base]) {
      const res = await get(bob, `${base}/pages/${pageId}/export`);
      expect(res.statusCode).toBe(404);
      expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
    }
  });
});

describe("exportWorkspace", () => {
  it("downloads the caller's workspace and refuses the others", async () => {
    await newPage(bob, "Bob's page");
    const res = await get(bob, `${bob.base}/export`);
    expect(res.statusCode).toBe(200);
    expect([...readZip(res.rawPayload).keys()].map((path) => path.split("/").at(-1))).toEqual(["Bob's page.md"]);
    expect((await get(bob, `${ada.base}/export`)).statusCode).toBe(404);
  });

  it("has no HEAD routes: they would make the whole export and throw it away", async () => {
    const pageId = await newPage(ada, "Big");
    for (const path of ["/export", `/pages/${pageId}/export`]) {
      const res = await app.inject({ method: "HEAD", url: `${ada.base}${path}`, headers: ada.headers });
      expect(res.statusCode).toBe(404);
    }
  });

  it("allows ten exports in ten minutes", async () => {
    const carl = await signIn("Carl");
    const codes: number[] = [];
    for (let i = 0; i < 11; i += 1) codes.push((await get(carl, `${carl.base}/export`)).statusCode);
    expect(codes).toEqual([...Array<number>(10).fill(200), 429]);
  });
});
