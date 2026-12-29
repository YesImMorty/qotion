// A video uploaded from the slash menu and one dropped on the page play in place, seek, and are still there after a
// reload; a page dressed up as a video is only offered as a download. "Replace" takes only an upload, and a server
// fault is not blamed on the file.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

// Four silent seconds of one colour, VP8.
const CLIP = Buffer.from(
  [
    "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAANbEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTb",
    "uMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggMO7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS",
    "4xMDJEiYhAr0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIrQ6WfHsGobWcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QdzWUA4JCwgSC6gRKa",
    "gQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAyc3PVY8CLY8WIrQ6WfHsGobVnyK",
    "BFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAyIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDQuMDAwMDAwMDAwAB9DtnVBV+eBAKO8gQAA",
    "gNACAJ0BKiAAEgAARwiFhYiFhIgCAgJ1qgP4AgghKZ5w/vtol/89M15g/yc//bkf7cj/bkf/tsIAo5WBAfQAsQEAARAQABgAGFgv9AAIcACjvI",
    "ED6IDQAgCdASogABIAAEcIhYWIhYSIAgICdaoD+AIIISmecP77aJf/PTNeYP8nP/25H+3I/25H/7bCAKOVgQXcALEBAAEQEAAYABhYL/QACHAA",
    "o7yBB9CA0AIAnQEqIAASAABHCIWFiIWEiAICAnWqA/gCCCEpnnD++2iX/z0zXmD/Jz/9uR/tyP9uR/+2wgCjlYEJxACxAQABEBAAGAAYWC/0AA",
    "hwAKO8gQu4gNACAJ0BKiAAEgAARwiFhYiFhIgCAgJ1qgP4AgghKZ5w/vtol/89M15g/yc//bkf7cj/bkf/tsIAo5WBDawAsQEAARAQABgAGFgv",
    "9AAIcAAcU7tryLuPs4EAt4r3gQHxggGx8IEDu5CzggPot4r3gQHxggGx8IFYu5CzggfQt4r3gQHxggGx8IGtu5Gzggu4t4v3gQHxggGx8IIBAg",
    "==",
  ].join(""),
  "base64",
);
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const HTML = Buffer.from("<!doctype html><title>not a video</title>");

async function openNewPage(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page.getByLabel("Page title")).toBeFocused();
  const editor = page.locator(".page-body .bn-editor");
  await editor.locator(".bn-inline-content").first().click();
  return editor;
}

async function uploadVideo(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.keyboard.type("/video");
  await page.getByRole("option", { name: /^Video/ }).click();
  await expect(page.getByRole("tab", { name: "Embed" })).toHaveCount(0);
  await page.locator('input[type="file"]').last().setInputFiles({ name, mimeType: "video/webm", buffer });
}

async function dropVideo(editor: Locator, name: string, buffer: Buffer): Promise<void> {
  await editor.locator(".bn-block-outer").last().evaluate(
    (el, file) => {
      const dataTransfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(file.base64), (ch) => ch.charCodeAt(0));
      dataTransfer.items.add(new File([bytes], file.name, { type: "video/webm" }));
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 40, clientY: box.bottom - 2 };
      el.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true, ...at }));
    },
    { name, base64: buffer.toString("base64") },
  );
}

/** Plays muted, jumps to 3 s and reports where it got to. */
const playFromThree = (video: Locator): Promise<number> =>
  video.evaluate(async (el: HTMLVideoElement) => {
    el.muted = true;
    await el.play();
    const seeked = new Promise((resolve) => el.addEventListener("seeked", resolve, { once: true }));
    el.currentTime = 3;
    await seeked;
    el.pause();
    return el.currentTime;
  });

test("CUJ-218 uploaded videos play in the page", async ({ page, context }) => {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj218"), name: "Media Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  const editor = await openNewPage(page);
  const videos = editor.locator("video");

  await uploadVideo(page, "harbour.webm", CLIP);
  await expect(videos).toHaveCount(1, { timeout: 15_000 });
  await dropVideo(editor, "market.webm", CLIP);
  await expect(videos).toHaveCount(2, { timeout: 15_000 });
  for (const video of [videos.first(), videos.last()]) {
    await expect(video).toHaveJSProperty("autoplay", false);
    await expect(video).toHaveAttribute("src", /^\/api\/v1\/files\//);
    expect(await playFromThree(video)).toBeGreaterThanOrEqual(3);
  }

  await page.reload();
  await expect(videos).toHaveCount(2, { timeout: 15_000 });
  expect(await playFromThree(videos.first())).toBeGreaterThanOrEqual(3);
});

test("CUJ-218 a web page named like a video is only a download", async ({ page, context }) => {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj218b"), name: "Media Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  const editor = await openNewPage(page);
  await uploadVideo(page, "clip.webm", HTML);

  const link = editor.getByRole("link", { name: "Download" });
  await expect(link).toBeVisible({ timeout: 15_000 });
  const res = await context.request.get((await link.getAttribute("href")) ?? "");
  expect(res.headers()["content-type"]).toBe("application/octet-stream");
  expect(res.headers()["content-disposition"]).toMatch(/^attachment;/);
});

/** Selects the block and opens "Replace"; returns the names of the panel's tabs. */
async function replaceTabs(page: Page, media: Locator): Promise<string[]> {
  // The clip and the picture are too small to hit.
  await media.evaluate((el: HTMLElement) => Object.assign(el.style, { width: "240px", height: "160px" }));
  await media.click({ position: { x: 60, y: 40 } });
  await page.getByRole("button", { name: /^Replace/ }).click();
  await expect(page.getByRole("tab", { name: "Upload" })).toBeVisible();
  return page.getByRole("tab").allTextContents();
}

test("CUJ-218 a video is replaced by an upload only, an image still by a link too", async ({ page, context }) => {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj218c"), name: "Media Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  const editor = await openNewPage(page);
  await uploadVideo(page, "harbour.webm", CLIP);
  const video = editor.locator("video");
  await expect(video).toHaveCount(1, { timeout: 15_000 });
  const before = (await video.getAttribute("src")) ?? "";

  expect(await replaceTabs(page, video)).toEqual(["Upload"]);
  await page.locator('input[type="file"]').last().setInputFiles({ name: "market.webm", mimeType: "video/webm", buffer: CLIP });
  await expect(video).not.toHaveAttribute("src", before, { timeout: 15_000 });
  await expect(video).toHaveAttribute("src", /^\/api\/v1\/files\//);
  expect(await playFromThree(video)).toBeGreaterThanOrEqual(3);

  await openNewPage(page);
  await page.keyboard.type("/image");
  await page.getByRole("option", { name: /^Image/ }).click();
  await page.locator('input[type="file"]').last().setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PIXEL });
  const image = editor.locator("img");
  await expect(image).toHaveCount(1, { timeout: 15_000 });
  expect(await replaceTabs(page, image)).toEqual(["Upload", "Embed"]);
});

test("CUJ-218 a video is back after a server fault without a page reload", async ({ page, context }) => {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj218d"), name: "Media Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  const editor = await openNewPage(page);
  await uploadVideo(page, "harbour.webm", CLIP);
  const video = editor.locator("video");
  await expect(video).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByText(/^Edited/)).toBeVisible();

  const files = /\/api\/v1\/files\/[0-9a-f-]+$/;
  await page.route(files, (route) => route.fulfill({ status: 502, body: "bad gateway" }));
  await page.reload();
  await expect(editor.getByText("Couldn't load this video file.")).toBeVisible({ timeout: 15_000 });
  await expect(video).toBeHidden();
  await page.unroute(files);
  await editor.getByRole("button", { name: "Try again" }).click();
  await expect(video).toBeVisible();
  expect(await playFromThree(video)).toBeGreaterThanOrEqual(3);
});
