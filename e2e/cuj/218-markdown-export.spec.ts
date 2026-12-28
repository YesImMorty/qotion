import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const origin = () => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

async function newPage(page: Page, me: SignedIn, input: { title: string; parentPageId: string | null }): Promise<string> {
  const base = `/api/v1/workspaces/${me.workspaceId}`;
  const headers = { Origin: origin(), "X-TN-Account": String(me.accountIndex), "X-TN-User": me.userId };
  const teams: { teams: { id: string }[] } = await (await page.request.get(`${base}/teams`, { headers })).json();
  const res = await page.request.post(`${base}/pages`, { headers, data: { ...input, teamId: teams.teams[0]?.id, afterId: null } });
  expect(res.status()).toBe(201);
  const created: { page: { id: string } } = await res.json();
  return created.page.id;
}

/** File names stand uncompressed in a ZIP. */
async function savedArchive(download: Download): Promise<string> {
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
  return bytes.toString("utf8");
}

test("a page and a workspace download as Markdown", async ({ page, context }) => {
  const me = await signIn(context, { email: uniqueEmail("cuj218"), name: "Export Tester" });
  const parentPageId = await newPage(page, me, { title: "Road trip", parentPageId: null });
  await newPage(page, me, { title: "Packing", parentPageId });
  await newPage(page, me, { title: "Elsewhere", parentPageId: null });

  await page.goto(`/u/${me.accountIndex}/w/${me.slug}/p/${parentPageId}`);
  await page.getByRole("button", { name: "Page actions" }).click();
  const pageDownload = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export as Markdown" }).click();
  const one = await pageDownload;
  expect(one.suggestedFilename()).toBe("Road trip.zip");
  const pageArchive = await savedArchive(one);
  expect(pageArchive).toContain("Road trip/Packing.md");
  expect(pageArchive).not.toContain("Elsewhere.md");

  await page.goto(`/u/${me.accountIndex}/w/${me.slug}/settings/workspace`);
  const workspaceDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as Markdown" }).click();
  const all = await savedArchive(await workspaceDownload);
  expect(all).toContain("/Road trip/Packing.md");
  expect(all).toContain("/Elsewhere.md");
});
